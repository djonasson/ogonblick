// Texts shown outside the overlay: tray, native dialogs, exports.
// The overlay's own texts are in ui/i18n.js; keep the language list in both files in step.
const STRINGS = {
  en: {
    'tray.tooltip': 'Öjnablick — hold {hotkey} to dictate a task',
    'tray.new': 'New task',
    'tray.board': 'Task list',
    'tray.quit': 'Quit Öjnablick',
    'tray.update': 'Restart to update to {version}',
    'hotkey.taken': 'The shortcut {hotkey} is already used by another app. Open Öjnablick from the tray icon and choose another one in Settings.',
    'db.openFailed': 'Could not open the task database in {dir}:\n{error}\n\nUsing the default location for now.',
    'db.chooseTitle': 'Choose the folder for the Öjnablick database',
    'db.moveQuestion': 'Move the database to this folder?',
    'db.moveDetail': 'Your tasks are copied there and Öjnablick uses the new location from now on. The current file is left in place as a backup.',
    'db.moveButton': 'Move database',
    'db.useQuestion': 'Use the database already in this folder?',
    'db.useDetail': 'That folder already contains a Öjnablick database. Öjnablick will switch to it; your current tasks stay in the current database and are not merged.',
    'db.useButton': 'Use that database',
    'cancel': 'Cancel',
    'export.heading': 'Tasks',
    'export.due': 'due {due}',
    'prio.0': 'Unsorted', 'prio.1': 'Urgent', 'prio.2': 'High', 'prio.3': 'Normal', 'prio.4': 'Low',
  },
  it: {
    'tray.tooltip': 'Öjnablick — tieni premuto {hotkey} per dettare un’attività',
    'tray.new': 'Nuova attività',
    'tray.board': 'Elenco attività',
    'tray.quit': 'Esci da Öjnablick',
    'tray.update': 'Riavvia per aggiornare alla {version}',
    'hotkey.taken': 'La scorciatoia {hotkey} è già usata da un’altra applicazione. Apri Öjnablick dall’icona nell’area di notifica e scegline un’altra nelle Impostazioni.',
    'db.openFailed': 'Impossibile aprire il database delle attività in {dir}:\n{error}\n\nPer ora viene usata la posizione predefinita.',
    'db.chooseTitle': 'Scegli la cartella per il database di Öjnablick',
    'db.moveQuestion': 'Spostare il database in questa cartella?',
    'db.moveDetail': 'Le attività vengono copiate lì e da ora Öjnablick usa la nuova posizione. Il file attuale resta dov’è come copia di sicurezza.',
    'db.moveButton': 'Sposta il database',
    'db.useQuestion': 'Usare il database già presente in questa cartella?',
    'db.useDetail': 'La cartella contiene già un database di Öjnablick. Öjnablick passerà a quello; le attività attuali restano nel database attuale e non vengono unite.',
    'db.useButton': 'Usa quel database',
    'cancel': 'Annulla',
    'export.heading': 'Attività',
    'export.due': 'scadenza {due}',
    'prio.0': 'Da classificare', 'prio.1': 'Urgente', 'prio.2': 'Alta', 'prio.3': 'Normale', 'prio.4': 'Bassa',
  },
};

const LANGUAGES = Object.keys(STRINGS);
let lang = 'en';

function setLanguage(l) { lang = LANGUAGES.includes(l) ? l : 'en'; }
function tr(key, vars = {}) {
  const text = STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

module.exports = { LANGUAGES, setLanguage, tr };
