import {initializeApp} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-app.js";
import {
    getAuth,
    GoogleAuthProvider,
    onAuthStateChanged,
    signInWithPopup,
    signOut
} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-auth.js";
import {initFiles} from "./files.js";
import {get, getDatabase, onValue, ref, set, update} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-database.js";

const firebaseConfig = {
    apiKey: "AIzaSyAoQ1HuwnShOoYo2zDGSGciYieNAnp7gvQ",
    authDomain: "shared-edit.web.app",
    projectId: "shared-edit",
    storageBucket: "shared-edit.firebasestorage.app",
    messagingSenderId: "1074107012675",
    appId: "1:1074107012675:web:7ea00066e0c5ebc53226f6",
    databaseURL: "https://shared-edit-default-rtdb.firebaseio.com",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
const db = getDatabase(app);

const $ = (id) => document.getElementById(id);
const note = $('note');

let myEmail, currentOpened = 'Public', currentNode, unsubscribe;
let connected = true, pendingSaves = 0, saveFailed = false;

// Text arriving from the phone's share menu. Kept in sessionStorage so it survives sign-in.
const params = new URLSearchParams(location.search);
if (params.has('share-target')) {
    const parts = ['title', 'text', 'url'].map((name) => params.get(name)?.trim()).filter(Boolean);
    // apps often repeat the link or title inside the text
    const shared = parts.filter((part, i) => !parts.some((other, j) => j !== i && other.includes(part) && (other !== part || j < i)));
    if (shared.length) sessionStorage.setItem('share', shared.join('\n'));
    history.replaceState(null, '', location.pathname + location.hash);
}
let appendOnLoad;

const toEmail = (key) => key.replaceAll(',', '.');

function showScreen(id) {
    for (const screen of ['boot', 'signin', 'app']) {
        $(screen).hidden = screen !== id;
    }
}

function setMenu(open) {
    $('app').classList.toggle('menu-open', open);
    document.querySelectorAll('.open-menu').forEach((el) => el.setAttribute('aria-expanded', open));
}

function showView() {
    const files = location.hash === '#files';
    $('files-view').hidden = !files;
    $('notes-view').hidden = files;
    $('files-link').classList.toggle('active', files);
    $('app').classList.toggle('on-files', files);
    setMenu(false);
}

function showNotes() {
    if (location.hash === '#files') {
        history.replaceState(null, '', location.pathname);
        showView();
    }
}

function renderStatus() {
    let text = '';
    if (!connected) text = 'Offline';
    else if (saveFailed) text = 'Not saved';
    else if (pendingSaves > 0) text = 'Saving…';
    else if (!note.disabled) text = 'Live';
    $('status').textContent = text;
    $('status').classList.toggle('bad', !connected || saveFailed);
}

// Database key for the conversation with `key`: "public", or both email keys joined.
function noteId(key) {
    if (key === 'Public') return 'public';
    return key.localeCompare(myEmail) === -1 ? myEmail + '_' + key : key + '_' + myEmail;
}

const notePath = (id) => id === 'public' ? id : 'all/' + id;

function openNote() {
    unsubscribe?.(); // stop listening to the previous note

    const isPublic = currentOpened === 'Public';
    $('chat-title').textContent = isPublic ? 'Public' : toEmail(currentOpened);
    $('chat-subtitle').textContent = isPublic ? 'Everyone can see and edit' : 'Shared between you two';

    note.value = '';
    note.disabled = true;
    saveFailed = false;
    $('note-error').hidden = true;
    $('note-loading').hidden = false;
    renderStatus();

    currentNode = noteId(currentOpened);
    unsubscribe = onValue(ref(db, notePath(currentNode)), (snap) => {
        const value = snap.val() || '';
        if (note.value !== value) {
            const {selectionStart, selectionEnd} = note;
            note.value = value;
            if (document.activeElement === note) {
                note.setSelectionRange(selectionStart, selectionEnd);
            }
        }
        note.disabled = false;
        $('note-loading').hidden = true;
        if (appendOnLoad) {
            const separator = note.value && !note.value.endsWith('\n') ? '\n' : '';
            note.value += separator + appendOnLoad;
            appendOnLoad = undefined;
            note.scrollTop = note.scrollHeight;
            save();
        }
        renderStatus();
    }, (error) => {
        console.error(error);
        note.disabled = true;
        $('note-loading').hidden = true;
        $('note-error').hidden = false;
        renderStatus();
    });
}

async function save() {
    const id = currentNode;
    const text = note.value;
    pendingSaves++;
    saveFailed = false;
    renderStatus();
    try {
        // one atomic write, so the note and its length never disagree
        await update(ref(db), {[notePath(id)]: text, ['meta/' + id]: text.length});
    } catch (error) {
        console.error(error);
        if (id === currentNode) saveFailed = true;
    } finally {
        pendingSaves--;
        renderStatus();
    }
}

function avatar(name) {
    const el = document.createElement('span');
    el.className = 'avatar';
    el.textContent = name === 'Public' ? '#' : name[0];
    el.setAttribute('aria-hidden', 'true');
    return el;
}

function select(key) {
    document.querySelectorAll('#user-list .user-item').forEach((el) => el.classList.toggle('active', el.dataset.key === key));
    currentOpened = key;
    set(ref(db, '/user/' + myEmail + '/open'), key).catch(console.error);
    openNote();
}

function askShareTarget(keys) {
    const text = sessionStorage.getItem('share');
    if (!text) return;

    $('share-preview').textContent = text;
    $('share-list').replaceChildren(...keys.map((key) => {
        const name = key === 'Public' ? 'Public (everyone can see)' : toEmail(key);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'user-item';
        const label = document.createElement('span');
        label.className = 'grow ellipsis';
        label.textContent = name;
        button.append(avatar(key === 'Public' ? key : name), label);
        button.addEventListener('click', () => {
            sessionStorage.removeItem('share');
            $('share-dialog').close();
            appendOnLoad = text;
            showNotes();
            select(key);
        });
        const item = document.createElement('li');
        item.append(button);
        return item;
    }));
    $('share-dialog').showModal();
}

function discardShare() {
    sessionStorage.removeItem('share');
    $('share-dialog').close();
}

function userItem(key) {
    const name = key === 'Public' ? key : toEmail(key);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'user-item';
    button.classList.toggle('active', key === currentOpened);
    button.title = name;

    const label = document.createElement('span');
    label.className = 'grow ellipsis';
    label.textContent = name;
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.hidden = true;
    dot.setAttribute('role', 'img');
    button.append(avatar(name), label, dot);

    // only the length is read here, never the note itself
    onValue(ref(db, 'meta/' + noteId(key)), (snap) => {
        const length = snap.val() || 0;
        dot.hidden = length === 0;
        dot.title = length === 1 ? '1 character' : length + ' characters';
        dot.setAttribute('aria-label', dot.title);
    }, console.error);

    button.dataset.key = key;
    button.addEventListener('click', () => {
        setMenu(false);
        showNotes();
        if (key !== currentOpened) select(key);
    });

    const item = document.createElement('li');
    item.append(button);
    return item;
}

function filterUsers() {
    const query = $('search').value.trim().toLowerCase();
    let found = 0;
    for (const item of $('user-list').children) {
        item.hidden = !item.textContent.toLowerCase().includes(query);
        if (!item.hidden) found++;
    }
    $('no-results').hidden = found > 0;
}

function showSkeletons() {
    $('user-list').replaceChildren(...Array.from({length: 5}, () => {
        const item = document.createElement('li');
        item.className = 'skeleton';
        return item;
    }));
}

async function loadUsers() {
    const userRef = ref(db, '/user/' + myEmail);
    const snap = await get(userRef);
    if (!snap.exists() || !snap.val().open) {
        await set(userRef, {open: 'Public'});
        currentOpened = 'Public';
    } else {
        currentOpened = snap.val().open;
    }

    const users = (await get(ref(db, '/user'))).val() || {};
    const others = Object.keys(users).filter((key) => key !== myEmail).sort();
    if (!others.includes(currentOpened)) currentOpened = 'Public';

    $('user-list').replaceChildren(...['Public', ...others].map(userItem));
    filterUsers();
    return ['Public', ...others];
}

onAuthStateChanged(auth, async (user) => {
    if (!user) return showScreen('signin');

    myEmail = user.email.replaceAll('.', ',');
    const name = user.displayName || user.email;
    $('my-name').textContent = name;
    $('my-email').textContent = user.email;
    $('my-avatar').textContent = name[0];

    showScreen('app');
    showView();
    if (!$('slots').children.length) initFiles(app, db, user.email);
    showSkeletons();
    try {
        const keys = await loadUsers();
        openNote();
        askShareTarget(keys);
    } catch (error) {
        console.error(error);
        $('user-list').replaceChildren();
        $('note-loading').hidden = true;
        $('note-error').hidden = false;
    }
});

onValue(ref(db, '.info/connected'), (snap) => {
    connected = snap.val() === true;
    // the first value is always false, so give the connection a moment
    setTimeout(renderStatus, connected ? 0 : 2000);
});

$('signin-btn').addEventListener('click', async () => {
    $('signin-btn').disabled = true;
    $('signin-error').hidden = true;
    try {
        await signInWithPopup(auth, provider);
    } catch (error) {
        console.error(error);
        $('signin-error').textContent = 'Sign-in failed (' + (error.code || error.message) + '). Please try again.';
        $('signin-error').hidden = false;
    } finally {
        $('signin-btn').disabled = false;
    }
});

$('logout-btn').addEventListener('click', async () => {
    $('logout-btn').disabled = true;
    await signOut(auth);
    await window.caches?.delete('shared-edit-incoming');
    location.reload();
});

$('retry-btn').addEventListener('click', () => location.reload());
document.querySelectorAll('.open-menu').forEach((el) => el.addEventListener('click', () => setMenu(true)));
addEventListener('hashchange', showView);
$('close-menu').addEventListener('click', () => setMenu(false));
$('scrim').addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMenu(false);
});
$('search').addEventListener('input', filterUsers);
note.addEventListener('input', save);

$('share-cancel').addEventListener('click', discardShare);
$('share-dialog').addEventListener('cancel', discardShare);

const showInstall = () => $('install-btn').hidden = !window.installPrompt;
addEventListener('installable', showInstall);
addEventListener('appinstalled', () => $('install-btn').hidden = true);
showInstall();
$('install-btn').addEventListener('click', async () => {
    const prompt = window.installPrompt;
    window.installPrompt = undefined;
    showInstall();
    await prompt?.prompt();
});

navigator.serviceWorker?.register('sw.js').catch(console.error);
