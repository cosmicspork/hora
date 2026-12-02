import '@tracon/ui/index.css';
import { connectChrome, connectTheme } from '@tracon/ui';
import { mount } from 'svelte';
import App from './App.svelte';
import './style.css';

// Before the first paint: follow the theme of the Tracon interface framing
// this page, or the system when hora is opened standalone.
connectTheme();
// In Tracon on a phone, take the whole height: every view's end and the
// entry editor's are padded clear of the navigation mark (.page-end).
connectChrome();

const target = document.getElementById('app');
if (!target) throw new Error('Missing hora application root');
mount(App, { target });
