import React from 'react';
import ReactDOM from 'react-dom/client';
import { OperatorApp } from './OperatorApp';
import './operator.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <OperatorApp />
  </React.StrictMode>,
);
