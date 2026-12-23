/**
 * Reprise unique des données d'une ancienne version (renommage Pointeuse → Tempik).
 * Windows range les données dans %APPDATA%\<nom de l'appli> : le nouveau nom repart d'un dossier vide,
 * on y copie donc une seule fois le data.json le plus à jour :
 *   1. « Pointeuse » s'il a déjà repris l'édition Test (fichier témoin reprise-test.ok) ;
 *   2. sinon « Pointeuse Test » (c'est l'édition utilisée au quotidien) ;
 *   3. sinon « Pointeuse ».
 * Les anciens dossiers ne sont jamais modifiés. Un data.json déjà présent est gardé en copie.
 */
import fs from 'node:fs';
import path from 'node:path';

const readable = (file) => {
  try {
    JSON.parse(fs.readFileSync(file, 'utf8'));
    return true;
  } catch {
    return false;
  }
};

/** Choisit le data.json à reprendre parmi les anciens dossiers (ou null). */
export function previousDataFile(appData) {
  const base = path.join(appData, 'Pointeuse');
  const test = path.join(appData, 'Pointeuse Test');
  const candidates = fs.existsSync(path.join(base, 'reprise-test.ok'))
    ? [base, test]
    : [test, base];
  return candidates.map((d) => path.join(d, 'data.json')).find((f) => fs.existsSync(f) && readable(f)) ?? null;
}

export function importPreviousData(dir, appData) {
  try {
    const marker = path.join(dir, 'reprise.ok');
    if (fs.existsSync(marker)) return false;
    const target = path.join(dir, 'data.json');
    const source = previousDataFile(appData);
    fs.mkdirSync(dir, { recursive: true });
    if (!source || fs.existsSync(target)) {
      fs.writeFileSync(marker, `Rien à reprendre le ${new Date().toISOString()}\n`);
      return false;
    }
    fs.copyFileSync(source, target);
    fs.writeFileSync(marker, `Données reprises de ${source} le ${new Date().toISOString()}\n`);
    return true;
  } catch (err) {
    console.error('[reprise] impossible de reprendre les données', err);
    return false;
  }
}
