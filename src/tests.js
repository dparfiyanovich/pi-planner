/* Тесты ядра (DOM-free). Запуск: node src/tests.js */
'use strict';

const Core = require('./core.js');

const cases = Core.testCases();
let pass = 0;
let fail = 0;

cases.forEach(function (c) {
  try {
    c.fn();
    pass++;
    console.log('  ✓ ' + c.name);
  } catch (e) {
    fail++;
    console.log('  ✗ ' + c.name + '\n    ' + e.message);
  }
});

console.log('\n' + pass + '/' + cases.length + ' прошло' + (fail ? ', ' + fail + ' ПАДАЛО' : ''));
process.exit(fail ? 1 : 0);
