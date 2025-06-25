import {initializeApp} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-app.js";
import {
    getAuth,
    GoogleAuthProvider,
    onAuthStateChanged,
    signInWithPopup,
    signOut
} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-auth.js";
import {get, getDatabase, onValue, ref, set} from "https://www.gstatic.com/firebasejs/9.6.11/firebase-database.js";

const firebaseConfig = {
    apiKey: "AIzaSyAoQ1HuwnShOoYo2zDGSGciYieNAnp7gvQ",
    authDomain: "shared-edit.firebaseapp.com",
    projectId: "shared-edit",
    storageBucket: "shared-edit.appspot.com",
    messagingSenderId: "1074107012675",
    appId: "1:1074107012675:web:7ea00066e0c5ebc53226f6",
    databaseURL: "https://shared-edit-default-rtdb.firebaseio.com",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();
const db = getDatabase(app);

let myEmail, currentOpened = 'Public', currentNode;
const $menu = $('.menu');
const $ul = $('.user-list');

function signin() {
    signInWithPopup(auth, provider).catch(console.error);
}

function onUserChange() {
    if (currentNode) currentNode.off?.(); // remove old listener if any

    let path;
    if (currentOpened === 'Public') {
        path = 'public';
    } else {
        let nd = currentOpened + '_' + myEmail;
        if (currentOpened.localeCompare(myEmail) === -1) {
            nd = myEmail + '_' + currentOpened;
        }
        path = 'all/' + nd;
    }

    currentNode = ref(db, path);
    onValue(currentNode, (snap) => {
        $('textarea').val(snap.val() || '');
    });
}

function changed(e) {
    if (currentNode) {
        set(currentNode, e.value);
    }
}

onAuthStateChanged(auth, async (user) => {
    if (!user) return signin();
    myEmail = user.email.replaceAll('.', ',');

    const userRef = ref(db, '/user/' + myEmail);
    const snap = await get(userRef);
    if (!snap.exists()) {
        await set(userRef, {open: 'Public'});
    } else if (!snap.val().open) {
        await set(userRef, {open: 'Public'});
    } else {
        currentOpened = snap.val().open;
    }

    const allUsersSnap = await get(ref(db, '/user'));
    const userList = allUsersSnap.val();
    $ul.empty();
    $ul.append(`<li class="${currentOpened === 'Public' ? 'active' : ''}">Public</li>`);

    for (let user in userList) {
        if (user === myEmail) continue;
        let e = user.replaceAll(',', '.');
        $ul.append(`<li class="${user === currentOpened ? 'active' : ''}">${e}</li>`);
    }

    $('li', $ul).click(function () {
        $('li', $ul).removeClass('active');
        $(this).addClass('active');
        currentOpened = this.innerHTML.replaceAll('.', ',');
        set(ref(db, '/user/' + myEmail + '/open'), currentOpened);
        onUserChange();
    });

    onUserChange();
});

$('.menu-btn').click(() => $menu.toggleClass('active'));
$('textarea').on('input', function () {
    changed(this);
});

window.signout = () => {
    signOut(auth).then(() => location.reload());
};

console.log('version 2.0.0 with Firebase v9');
