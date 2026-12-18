import { render } from 'preact';
import { App } from './App';
import { persistOnce } from './storage';
import './styles.css';

void persistOnce();
render(<App />, document.getElementById('app')!);
