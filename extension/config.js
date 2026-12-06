// Configure view for the First Chatter panel. The streamer pastes the pairing code Streamer Hub generated; the
// Worker links this channel to it. Unlink removes the pairing and the public board.

const WORKER_URL = 'https://streamerhub-panel.pages.dev';

const STRINGS = {
  en: {
    title: 'First Chatter',
    intro: 'Who was first to chat after each stream. Connect this channel to Streamer Hub once.',
    label: 'Pairing code',
    hint: 'Create the code in Streamer Hub: Settings > Connections > First-chatter board.',
    save: 'Save',
    unlink: 'Unlink',
    linked: 'Linked to Streamer Hub',
    unlinked: 'Not linked yet',
    checking: 'Checking…',
    invalid: 'The code is 10 letters or digits, shown in Streamer Hub.',
    notBroadcaster: 'Only the channel owner can link Streamer Hub.',
    wrongCode: 'That code is not valid. Create a new one in Streamer Hub and paste it again.',
    unreachable: 'Could not reach Streamer Hub. Try again in a moment.',
    saved: 'Linked. The panel will show the board on this channel.',
    unlinkedNow: 'Unlinked. The panel no longer shows this channel’s board.',
  },
  ar: {
    title: 'أول من كتب',
    intro: 'من كان أول من يكتب في الشات بعد كل بث. اربط هذه القناة بـ Streamer Hub مرة واحدة.',
    label: 'رمز الربط',
    hint: 'أنشئ الرمز في Streamer Hub: الإعدادات > الاتصالات > لوحة أول من يكتب.',
    save: 'حفظ',
    unlink: 'فصل الربط',
    linked: 'مرتبطة بـ Streamer Hub',
    unlinked: 'غير مرتبطة بعد',
    checking: 'جارٍ التحقق…',
    invalid: 'الرمز من 10 حروف أو أرقام، ويظهر في Streamer Hub.',
    notBroadcaster: 'مالك القناة فقط يمكنه ربط Streamer Hub.',
    wrongCode: 'الرمز غير صالح. أنشئ رمزاً جديداً في Streamer Hub والصقه من جديد.',
    unreachable: 'تعذّر الوصول إلى Streamer Hub. حاول بعد لحظات.',
    saved: 'تم الربط. ستظهر اللوحة على هذه القناة.',
    unlinkedNow: 'تم فصل الربط. لن تعرض اللوحة لوحة هذه القناة.',
  },
};

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const params = new URLSearchParams(window.location.search);
const preview = params.has('preview');

const statusBox = document.getElementById('status');
const statusText = document.getElementById('status-text');
const form = document.getElementById('form');
const input = document.getElementById('code');
const save = document.getElementById('save');
const unlink = document.getElementById('unlink');
const errorBox = document.getElementById('error');
const label = document.getElementById('label');
const hint = document.getElementById('hint');

let strings = STRINGS.en;
let token = null;
let paired = false;
let busy = false;

function applyLanguage(code) {
  strings = String(code).toLowerCase().startsWith('ar') ? STRINGS.ar : STRINGS.en;
  document.documentElement.lang = strings === STRINGS.ar ? 'ar' : 'en';
  document.documentElement.dir = strings === STRINGS.ar ? 'rtl' : 'ltr';
  document.getElementById('title').textContent = strings.title;
  document.getElementById('intro').textContent = strings.intro;
  label.textContent = strings.label;
  hint.textContent = strings.hint;
  save.textContent = strings.save;
  unlink.textContent = strings.unlink;
  renderStatus();
}

function renderStatus() {
  statusBox.dataset.linked = paired ? 'true' : 'false';
  statusText.textContent = paired ? strings.linked : strings.unlinked;
  unlink.hidden = !paired;
  input.closest('form').querySelector('label').hidden = paired;
  input.hidden = paired;
  save.hidden = paired;
}

function showError(message) {
  errorBox.hidden = !message;
  errorBox.textContent = message ?? '';
}

function setBusy(next) {
  busy = next;
  save.disabled = next || !validCode(input.value);
  unlink.disabled = next;
}

function validCode(value) {
  const code = value.trim().toUpperCase();
  return code.length === 10 && [...code].every((c) => ALPHABET.includes(c));
}

async function readState() {
  if (preview) {
    paired = params.get('preview') === 'linked';
    return renderStatus();
  }
  if (!token) return;
  try {
    const response = await fetch(`${WORKER_URL}/pair`, { headers: { 'x-extension-jwt': token }, cache: 'no-store' });
    if (!response.ok) throw new Error(String(response.status));
    paired = !!(await response.json()).paired;
    renderStatus();
  } catch {
    statusText.textContent = strings.unreachable;
  }
}

async function link() {
  const code = input.value.trim().toUpperCase();
  if (!validCode(code)) return showError(strings.invalid);
  if (preview) {
    paired = true;
    renderStatus();
    return;
  }
  setBusy(true);
  showError(null);
  try {
    const response = await fetch(`${WORKER_URL}/pair`, {
      method: 'POST',
      headers: { 'x-extension-jwt': token, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (response.status === 401) throw new Error('wrong-code');
    if (response.status === 403) throw new Error('broadcaster');
    if (!response.ok) throw new Error(`http-${response.status}`);
    paired = true;
    input.value = '';
    renderStatus();
    statusText.textContent = strings.saved;
  } catch (error) {
    showError(
      error.message === 'broadcaster' ? strings.notBroadcaster : error.message === 'wrong-code' ? strings.wrongCode : strings.unreachable,
    );
  } finally {
    setBusy(false);
  }
}

async function unlinkChannel() {
  if (preview) {
    paired = false;
    renderStatus();
    return;
  }
  setBusy(true);
  showError(null);
  try {
    const response = await fetch(`${WORKER_URL}/pair`, { method: 'DELETE', headers: { 'x-extension-jwt': token } });
    if (!response.ok) throw new Error(String(response.status));
    paired = false;
    renderStatus();
    statusText.textContent = strings.unlinkedNow;
  } catch {
    showError(strings.unreachable);
  } finally {
    setBusy(false);
  }
}

input.addEventListener('input', () => {
  input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  save.disabled = busy || !validCode(input.value);
  showError(null);
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void link();
});

unlink.addEventListener('click', () => void unlinkChannel());

function start() {
  applyLanguage(params.get('language') ?? navigator.language ?? 'en');
  input.value = '';
  setBusy(false);
  if (preview) {
    void readState();
    return;
  }
  const ext = window.Twitch?.ext;
  if (!ext) {
    statusText.textContent = strings.unreachable;
    return;
  }
  statusText.textContent = strings.checking;
  ext.onContext((context) => {
    if (context?.language) applyLanguage(context.language);
  });
  ext.onAuthorized((auth) => {
    token = auth?.token ?? null;
    void readState();
  });
}

start();
