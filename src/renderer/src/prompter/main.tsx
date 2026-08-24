import React from 'react';
import ReactDOM from 'react-dom/client';
import { PrompterApp } from './PrompterApp';
import './prompter.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <PrompterApp />
  </React.StrictMode>,
);
