import {
    deleteObject,
    getDownloadURL,
    getStorage,
    ref as storageRef,
    uploadBytesResumable
} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-storage.js";
import {onValue, ref, remove, runTransaction} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-database.js";

// Keep in step with storage.rules.
const SLOTS = 10;
const MAX_FILE = 100 * 1024 * 1024;
const CAPACITY = SLOTS * MAX_FILE;

const SHARE_CACHE = 'shared-edit-incoming'; // filled by sw.js
const SHARE_KEY = '/__share-file';

const $ = (id) => document.getElementById(id);

async function sharedFile() {
    const response = await (await window.caches?.open(SHARE_CACHE))?.match(SHARE_KEY);
    if (!response) return null;
    const name = decodeURIComponent(response.headers.get('X-File-Name') || 'shared-file');
    return new File([await response.blob()], name, {type: response.headers.get('Content-Type')});
}

const forgetSharedFile = () => window.caches?.delete(SHARE_CACHE);

export function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(text, onClick, className = 'btn') {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
}

export function initFiles(app, db, email) {
    const storage = getStorage(app);
    const records = {};           // what the database says is in each slot
    const uploads = new Map();    // uploads running in this tab
    const errors = {};
    const cards = [];
    const loaded = new Set();
    let incoming = null;          // a file from the share menu, waiting for a slot

    const fileAt = (slot) => storageRef(storage, 'slots/' + slot);
    const recordAt = (slot) => ref(db, 'files/' + slot);

    const deleteStored = (slot) => deleteObject(fileAt(slot)).catch((error) => {
        if (error.code !== 'storage/object-not-found') throw error;
    });

    function renderUsage() {
        const used = Object.values(records).reduce((sum, record) => sum + (record?.size || 0), 0);
        const count = Object.values(records).filter(Boolean).length;
        $('usage-used').textContent = formatSize(used) + ' used';
        $('usage-free').textContent = formatSize(Math.max(CAPACITY - used, 0)) + ' free';
        $('usage-total').textContent = `${count} of ${SLOTS} slots · ${formatSize(CAPACITY)} total · ${formatSize(MAX_FILE)} per file`;
        $('usage-bar').value = used / CAPACITY;
    }

    function renderIncoming() {
        $('incoming').hidden = !incoming;
        if (incoming) {
            const tooBig = incoming.size > MAX_FILE;
            const full = loaded.size === SLOTS && Object.values(records).filter(Boolean).length === SLOTS;
            $('incoming-name').textContent = incoming.name;
            $('incoming-info').textContent = formatSize(incoming.size) + ' · ' + (
                tooBig ? `Too large. The limit is ${formatSize(MAX_FILE)}.`
                    : full ? 'All slots are full. Remove a file to make room.'
                        : 'Choose an empty slot below. Everyone signed in will see it.');
        }
        cards.forEach((card, slot) => renderSlot(slot));
    }

    async function uploadShared(slot) {
        const file = incoming;
        incoming = null; // so it can't be put in two slots
        renderIncoming();
        if (await start(slot, file)) {
            await forgetSharedFile();
        } else {
            incoming = file; // keep it for another try
            renderIncoming();
        }
    }

    function renderSlot(slot) {
        const card = cards[slot];
        const record = records[slot];
        const upload = uploads.get(slot);
        card.replaceChildren(el('small', 'slot-number', 'Slot ' + slot));

        if (!loaded.has(slot)) {
            card.append(el('span', 'spinner'));
            return;
        }

        if (!record) {
            const picker = el('label', 'btn picker', 'Upload file');
            const input = el('input');
            input.type = 'file';
            input.addEventListener('change', () => input.files[0] && start(slot, input.files[0]));
            picker.append(input);
            card.append(el('p', 'muted', 'Empty'));
            if (incoming && incoming.size <= MAX_FILE) {
                card.append(button('Upload shared file', () => uploadShared(slot), 'btn btn-primary push'));
                picker.classList.remove('picker');
                picker.classList.add('picker-secondary');
            }
            card.append(picker);
            if (errors[slot]) card.append(el('p', 'error', errors[slot]));
        } else {
            const name = el('strong', 'file-name', record.name);
            const details = `${formatSize(record.size)} · ${record.type}`;
            const owner = `${record.by} · ${new Date(record.at).toLocaleString()}`;
            card.append(name, el('span', 'muted', details), el('small', 'muted', owner));

            const actions = el('div', 'actions');
            if (upload) {
                const progress = el('progress');
                progress.value = upload.progress;
                card.append(progress);
                actions.append(
                    el('span', 'muted grow', Math.round(upload.progress * 100) + '%'),
                    button('Cancel', () => upload.task?.cancel()),
                );
            } else if (record.url) {
                const link = el('a', 'btn', 'Download');
                link.href = record.url;
                actions.append(link, button('Remove', () => removeFile(slot), 'btn danger'));
            } else {
                card.append(el('span', 'muted', 'Uploading from another device…'));
                actions.append(button('Clear', () => removeFile(slot), 'btn danger'));
            }
            card.append(actions);
        }
        if (record && errors[slot]) card.append(el('p', 'error', errors[slot]));
    }

    async function start(slot, file) {
        delete errors[slot];
        if (file.size > MAX_FILE) {
            errors[slot] = `${file.name} is ${formatSize(file.size)}. The limit is ${formatSize(MAX_FILE)}.`;
            renderSlot(slot);
            return false;
        }

        const record = {
            id: crypto.randomUUID(),
            name: file.name,
            size: file.size,
            type: file.type || 'unknown type',
            by: email,
            at: Date.now(),
        };
        const upload = {progress: 0};
        uploads.set(slot, upload);
        const mine = (current) => current?.id === record.id;

        try {
            // reserve the slot first, so two people can't fill it at once
            const reserved = await runTransaction(recordAt(slot), (current) => current ? undefined : record);
            if (!reserved.committed) throw new Error('taken');

            await deleteStored(slot); // clear anything left by an abandoned upload
            upload.task = uploadBytesResumable(fileAt(slot), file, {
                contentType: file.type || 'application/octet-stream',
                contentDisposition: "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
            });
            upload.task.on('state_changed', (snap) => {
                upload.progress = snap.totalBytes ? snap.bytesTransferred / snap.totalBytes : 0;
                renderSlot(slot);
            });
            await upload.task;

            const url = await getDownloadURL(fileAt(slot));
            const saved = await runTransaction(recordAt(slot), (current) => {
                if (current === null) return current; // not cached yet, or cleared
                return mine(current) ? {...record, url} : undefined;
            });
            if (!saved.snapshot.exists()) await deleteStored(slot); // cleared while uploading
            return true;
        } catch (error) {
            console.error(error);
            if (error.message === 'taken') errors[slot] = 'Someone else just used this slot.';
            else if (error.code !== 'storage/canceled') errors[slot] = 'Upload failed. Please try again.';
            await runTransaction(recordAt(slot), (current) => current === null || mine(current) ? null : undefined)
                .catch(console.error);
            return false;
        } finally {
            uploads.delete(slot);
            renderSlot(slot);
        }
    }

    async function removeFile(slot) {
        const record = records[slot];
        if (!confirm(`Remove "${record.name}" for everyone?`)) return;
        delete errors[slot];
        try {
            await deleteStored(slot);
            await remove(recordAt(slot));
        } catch (error) {
            console.error(error);
            errors[slot] = "Couldn't remove the file. Please try again.";
            renderSlot(slot);
        }
    }

    for (let slot = 1; slot <= SLOTS; slot++) {
        cards[slot] = el('li', 'slot');
        $('slots').append(cards[slot]);
        renderSlot(slot);
        onValue(recordAt(slot), (snap) => {
            loaded.add(slot);
            records[slot] = snap.val();
            renderSlot(slot);
            renderUsage();
            if (incoming) renderIncoming();
        }, (error) => {
            console.error(error);
            cards[slot].replaceChildren(el('p', 'error', "Couldn't load this slot."));
        });
    }
    renderUsage();

    $('incoming-discard').addEventListener('click', async () => {
        incoming = null;
        await forgetSharedFile();
        renderIncoming();
    });
    sharedFile().then((file) => {
        incoming = file;
        renderIncoming();
    }).catch(console.error);

    addEventListener('beforeunload', (event) => {
        if (uploads.size) event.preventDefault();
    });
}
