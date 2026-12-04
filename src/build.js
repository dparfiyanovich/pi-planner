/* Сборка: склеивает src/core.js + src/ui.js в index.html из шаблона.
   Запуск: node src/build.js */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, 'src', f), 'utf8');

const core = read('core.js');
const ui = read('ui.js');
const tpl = read('template.html');

if (!tpl.includes('/*__APP__*/')) {
  console.error('В template.html нет плейсхолдера /*__APP__*/');
  process.exit(1);
}

const app = core + '\n\n' + ui;
const out = tpl.split('/*__APP__*/').join(app);

fs.writeFileSync(path.join(root, 'index.html'), out);
console.log('OK: index.html собран, ' + (out.length / 1024).toFixed(1) + ' КБ');
