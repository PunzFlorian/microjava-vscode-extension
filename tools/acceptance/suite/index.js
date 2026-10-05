const path = require('path');
const Mocha = require(path.join(process.env.ACCEPT_REPO, 'node_modules/mocha'));

exports.run = function () {
  const mocha = new Mocha({ ui: 'tdd', timeout: 240000, color: false, grep: process.env.ACCEPT_GREP || undefined });
  mocha.addFile(path.join(__dirname, 'accept.test.js'));
  return new Promise((resolve, reject) => {
    mocha.run(failures => (failures ? reject(new Error(`${failures} failed`)) : resolve()));
  });
};
