// Regenerates the README screenshots: `npx electron scripts/screenshots.js`
// Runs the real UI against a throwaway profile with sample tasks, and places each
// capture on a drawn "desktop" (docs/screenshots/desktop.svg) so no real desktop is shown.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const W = 1600, H = 900;
const outDir = path.join(__dirname, '..', 'docs', 'screenshots');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-shots-'));
app.setPath('userData', profile);
process.env.OGONBLICK_NO_AUTOSTART = '1';
process.env.OGONBLICK_TRIGGER = path.join(profile, 'hotkey');   // not the pipe of the app the user is running
require('electron').dialog.showErrorBox = () => {};
require('../src/main.js');
const db = require('../src/db');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (offset, time) => {
  const d = new Date(Date.now() + offset * 86400e3);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return time ? `${iso}T${time}` : iso;
};

function seed() {
  const add = (title, priority, due, raw) => db.add({ title, priority, due: due || null, raw, reason: 'Sample' });
  add('Send the signed contract to legal', 1, day(1, '12:00'), 'so I need to remember to send the signed contract to legal before noon tomorrow, they are blocked');
  add('Fix the login timeout reported by support', 1, day(0, '17:00'));
  add('Prepare the slides for the quarterly review', 2, day(3));
  add('Renew the domain name before it expires', 2, day(12));
  add('Reply to Marta about the workshop agenda', 3, day(2));
  add('Book the dentist appointment', 3);
  add('Update the onboarding guide for new hires', 3);
  add('Look into a nicer desk lamp', 4);
  add('Sort the photos from the mountain trip', 4);
  const done = (title, priority, hoursAgo) => {
    const t = add(title, priority);
    db.update(t.id, { status: 'done' });
    db.setDoneAt(t.id, new Date(Date.now() - hoursAgo * 3600e3).toISOString());
  };
  done('Call the accountant about the VAT filing', 2, 0.5);
  done('Send the meeting notes to the team', 3, 26);
  done('Order new business cards', 4, 28);
  done('Review the pull request for the export feature', 2, 30);
  done('Submit the expense report', 2, 52);
  done('Back up the project folder', 3, 55);
  done('Confirm the venue for the offsite', 1, 100);
}

app.whenReady().then(async () => {
  try {
    await sleep(1500);
    fs.mkdirSync(outDir, { recursive: true });
    const win = BrowserWindow.getAllWindows()[0];
    const js = (code) => win.webContents.executeJavaScript(code, true);
    seed();
    app.emit('second-instance');
    win.setBounds({ x: 0, y: 0, width: W, height: H });
    await sleep(800);

    const desktop = await sharp(path.join(outDir, 'desktop.svg')).resize(W, H).png().toBuffer();
    const shot = async (name) => {
      await sleep(350);
      const overlay = await sharp((await win.webContents.capturePage()).toPNG()).resize(W, H).toBuffer();
      await sharp(desktop).composite([{ input: overlay }]).png({ compressionLevel: 9 }).toFile(path.join(outDir, name));
      console.log('wrote', name);
    };

    // 1. holding the shortcut and speaking
    await js(`document.body.classList.add('recording');
      [...document.getElementById('bars').children].forEach((b, i) => { b.style.transform = 'scaleY(' + [0.3, 0.55, 0.9, 0.6, 1, 0.75, 0.45, 0.8, 0.35][i] + ')'; });
      input.value = 'So I need to remember to send the signed contract to legal before noon tomorrow, they are'; 0`);
    await shot('1-dictating.png');

    // 2. released: condensed into a task, deadline and priority found
    await js(`document.body.classList.remove('recording');
      input.value = 'Send the signed contract to legal';
      setFormDue('${day(1, '12:00')}');
      setStatus('Urgent priority · due ${day(1, '12:00').replace('T', ' ')} — Enter to save'); 0`);
    await shot('2-task-ready.png');

    // 3. the task list
    await js(`input.value = ''; setFormDue(null); setStatus(''); setMode('board'); document.activeElement.blur(); 0`);
    await sleep(500);
    await shot('3-task-list.png');

    // 4. history
    await js(`toggleHistory(); document.activeElement.blur(); 0`);
    await sleep(500);
    await shot('4-history.png');
  } catch (e) { console.log('ERROR', e.stack); }
  app.isQuitting = true;
  app.quit();
});
