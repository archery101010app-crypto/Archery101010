const fs = require('fs');
const path = require('path');

const versionTsPath = path.join(__dirname, '../src/lib/version.ts');
const srcIqPath = path.join(__dirname, '../out/Archery101010.iq');

if (fs.existsSync(versionTsPath) && fs.existsSync(srcIqPath)) {
  const versionMatch = fs.readFileSync(versionTsPath, 'utf8').match(/"([^"]+)"/);
  const appVer = versionMatch ? versionMatch[1] : '';
  if (appVer) {
    const destIqPath = path.join(__dirname, `../out/Archery101010-v${appVer}.iq`);
    fs.copyFileSync(srcIqPath, destIqPath);
    console.log(`Prepared versioned Garmin Connect IQ package: out/Archery101010-v${appVer}.iq`);
  }
}
