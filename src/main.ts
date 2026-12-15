import { mount } from 'svelte';
// Fonts ship with the site, so the page never asks a font server for anything.
import '@fontsource/red-hat-display/600.css';
import '@fontsource/red-hat-text/400.css';
import '@fontsource/red-hat-text/500.css';
import '@fontsource/red-hat-mono/400.css';
import '@fontsource/red-hat-mono/500.css';
import './app.css';
import App from './App.svelte';

export default mount(App, { target: document.getElementById('app')! });
