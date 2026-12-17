'use strict';

const fs = require('node:fs');
const path = require('node:path');

const IMPORT = "const telegramAgentBridge = require('./telegram-agent-bridge');";
const ROUTE = "app.use('/api/telegram', telegramAgentBridge.router);";
const SCHEMA = '  await telegramAgentBridge.ensureSchema();';

function replaceOnce(source, anchor, addition) {
  const first = source.indexOf(anchor);
  if (first < 0 || first !== source.lastIndexOf(anchor)) {
    throw new Error(`Expected one server.js anchor: ${anchor}`);
  }
  return source.replace(anchor, `${addition}\n${anchor}`);
}

function install(serverPath) {
  let source = fs.readFileSync(serverPath, 'utf8');
  const alreadyInstalled = [IMPORT, ROUTE, SCHEMA].every((marker) => source.includes(marker));
  if (alreadyInstalled) return false;
  if ([IMPORT, ROUTE, SCHEMA].some((marker) => source.includes(marker))) {
    throw new Error('server.js has a partial Telegram integration; inspect it before changing anything.');
  }

  source = replaceOnce(source, "const seo = require('./seo');", IMPORT);
  source = replaceOnce(source, "app.use('/api', auth.loadSession);", ROUTE);
  source = replaceOnce(source, '  await chatbot.ensureSchema();', SCHEMA);

  const backupPath = `${serverPath}.before-telegram`;
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(serverPath, backupPath, fs.constants.COPYFILE_EXCL);
  }

  const mode = fs.statSync(serverPath).mode;
  const tempPath = `${serverPath}.telegram-tmp`;
  try {
    fs.writeFileSync(tempPath, source, { mode, flag: 'wx' });
    fs.renameSync(tempPath, serverPath);
  } catch (error) {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    throw error;
  }
  return true;
}

if (require.main === module) {
  try {
    const changed = install(path.join(__dirname, 'server.js'));
    console.log(changed ? 'Telegram integration added to server.js.' : 'Telegram integration is already installed.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { install };
