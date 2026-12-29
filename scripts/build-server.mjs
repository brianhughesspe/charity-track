import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const GAS_EXPORTS = [
  'doGet',
  'doPost',
  'authGetLoginUrl',
  'authExchangeCode',
  'authGetMe',
  'appBootstrap',
  'catalogGetItems',
  'donationsGetYear',
  'donationSave',
  'donationSaveBatch',
  'donationDelete',
  'charitySave',
  'charityArchive',
  'charityLookupIrs',
  'charityGetIrsDetail',
  'receiptGeneratePdf',
  'receiptUpload',
  'receiptGetFile',
  'adminSetSignupsEnabled',
  'adminListSuggestions',
  'adminResolveSuggestion',
  'adminToggleCatalogItemActive',
  'adminReloadCatalogCache',
  'adminPreviewCpiRefresh',
  'adminApplyCpiRefresh',
];

const distDir = path.resolve('dist');
fs.mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: [path.resolve('src/server/index.ts')],
  bundle: true,
  format: 'iife',
  globalName: '__CharityTrackServer',
  target: 'es2020',
  outfile: path.join(distDir, 'Code.js'),
  minify: false,
  footer: {
    js:
      '\n' +
      GAS_EXPORTS.map(
        (fn) => `function ${fn}() { return __CharityTrackServer.${fn}.apply(null, arguments); }`
      ).join('\n') +
      '\n',
  },
});

fs.copyFileSync(path.resolve('appsscript.json'), path.join(distDir, 'appsscript.json'));
console.log('Built dist/Code.js and copied dist/appsscript.json');
