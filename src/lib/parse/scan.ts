/**
 * Streams the items out of a large JSON document without ever holding the
 * whole document as one object.
 *
 * Google's location exports are one JSON document each, and an old
 * Records.json can be several hundred megabytes: JSON.parse on that can run a
 * browser tab out of memory. Every format we read has the same outline, though:
 * either a root array of entries, or a root object whose keys hold arrays of
 * entries. So we walk the text one character at a time, tracking strings and
 * nesting depth, cut out each entry's text, and JSON.parse just that.
 *
 * - Root array: each element that is an object or array is emitted with key null.
 * - Root object: for a key holding an array, each object or array element is
 *   emitted with that key; a key holding an object is emitted whole, once.
 *   Primitive values are skipped.
 */
export type ItemHandler = (key: string | null, value: unknown) => void;

export class JsonItemScanner {
  private depth = 0;
  private inString = false;
  private escaped = false;
  private rootIsArray: boolean | null = null;

  // Key tracking at depth 1 of a root object.
  private expectKey = false;
  private readingKey = false;
  private keyBuf = '';
  private currentKey: string | null = null;

  // The item being cut out: pieces from earlier chunks, plus where it starts in this one.
  private capturing = false;
  private captureDepth = 0; // depth at which the captured value closes
  private pieces: string[] = [];
  private captureStart = 0;
  private captureKey: string | null = null;

  constructor(private onItem: ItemHandler) {}

  write(chunk: string): void {
    const n = chunk.length;
    this.captureStart = 0;
    for (let i = 0; i < n; i++) {
      const c = chunk.charCodeAt(i);

      if (this.inString) {
        if (this.escaped) {
          this.escaped = false;
          if (this.readingKey) this.keyBuf += chunk[i];
        } else if (c === 92 /* \ */) {
          this.escaped = true;
          if (this.readingKey) this.keyBuf += chunk[i];
        } else if (c === 34 /* " */) {
          this.inString = false;
          if (this.readingKey) {
            this.readingKey = false;
            this.currentKey = JSON.parse(`"${this.keyBuf}"`);
          }
        } else if (this.readingKey) {
          this.keyBuf += chunk[i];
        }
        continue;
      }

      switch (c) {
        case 34: // "
          this.inString = true;
          if (this.depth === 1 && this.rootIsArray === false && this.expectKey && !this.capturing) {
            this.readingKey = true;
            this.keyBuf = '';
          }
          break;
        case 123: // {
        case 91: // [
          this.open(c === 91, i);
          break;
        case 125: // }
        case 93: // ]
          this.close(chunk, i);
          break;
        case 44: // ,
          if (this.depth === 1 && this.rootIsArray === false) this.expectKey = true;
          break;
        case 58: // :
          if (this.depth === 1 && this.rootIsArray === false) this.expectKey = false;
          break;
      }
    }
    if (this.capturing) this.pieces.push(chunk.slice(this.captureStart));
  }

  private open(isArray: boolean, i: number) {
    if (this.depth === 0) {
      this.rootIsArray = isArray;
      this.expectKey = !isArray;
      this.depth = 1;
      return;
    }
    if (!this.capturing) {
      const startsItem =
        (this.rootIsArray && this.depth === 1) || // element of the root array
        (!this.rootIsArray && this.depth === 1 && !isArray) || // object value of a root key
        (!this.rootIsArray && this.depth === 2 && this.inRootKeyArray); // element of a root key's array
      if (startsItem) {
        this.capturing = true;
        this.captureDepth = this.depth;
        this.captureStart = i;
        this.pieces = [];
        this.captureKey = this.rootIsArray ? null : this.currentKey;
      } else if (!this.rootIsArray && this.depth === 1 && isArray) {
        this.inRootKeyArray = true;
      }
    }
    this.depth++;
  }

  private inRootKeyArray = false;

  private close(chunk: string, i: number) {
    this.depth--;
    if (this.capturing && this.depth === this.captureDepth) {
      this.pieces.push(chunk.slice(this.captureStart, i + 1));
      const text = this.pieces.join('');
      this.capturing = false;
      this.pieces = [];
      this.onItem(this.captureKey, JSON.parse(text));
      return;
    }
    if (!this.rootIsArray && this.depth === 1 && this.inRootKeyArray) this.inRootKeyArray = false;
  }

  /** Throws if the document ended part-way through. */
  end(): void {
    if (this.depth !== 0 || this.inString) throw new Error('The file ended early. It may be cut off or not a complete export.');
  }
}

/** Scans a stream of text chunks, calling onItem for each entry. */
export async function scanText(chunks: AsyncIterable<string>, onItem: ItemHandler): Promise<void> {
  const scanner = new JsonItemScanner(onItem);
  for await (const chunk of chunks) scanner.write(chunk);
  scanner.end();
}
