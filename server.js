const express = require('express');
const multer = require('multer');
const bodyParser = require('body-parser');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const displayCopies = require('./lib/display-queue');
const createAuth = require('./lib/auth');

const app = express();
const PORT = process.env.PORT || 3000;
const auth = createAuth();

app.disable('x-powered-by');

// Statika poslužuje cijeli direktorij, pa se ovdje blokira sve što nije za javnost:
// tajne prijave (data/.auth), kôd servera, node_modules, skripte i datoteke s točkom.
const PRIVATE_PATH = /^\/(?:node_modules|lib|deploy|scripts|tmp|senzori\/server|tecaj\/server)(?:\/|$)|^\/(?:server\.js|package(?:-lock)?\.json|fix-broken-images\.js|check_images\.py|README\.md|missing_images_unique\.txt)$/i;
app.use((req, res, next) => {
    let p;
    try { p = decodeURIComponent(req.path); } catch (e) { return res.status(400).end(); }
    const hidden = p.split('/').some(seg => seg.startsWith('.') && seg !== '.well-known');
    if (hidden || PRIVATE_PATH.test(p.replace(/\/{2,}/g, '/'))) return res.status(404).send('Not found');
    next();
});

app.use(cors());
// Prijava: svaki zahtjev koji mijenja podatke (POST/PUT/DELETE...) traži valjanu
// sesiju, osim izričito javnih (lib/auth.js -> PUBLIC_WRITES). Ide prije parsera i
// multera, pa se neprijavljeni upload ni ne zapisuje na disk.
app.use(auth.guard);
// Gzip za HTML/CSS/JS/JSON (slike su već komprimirane pa ih middleware preskače).
// Ako paket još nije instaliran na hostingu (cPanel -> Run NPM Install), server radi i bez njega.
try {
    app.use(require('compression')());
} catch (err) {
    console.warn('compression nije instaliran - odgovori idu bez gzipa');
}
app.use(bodyParser.json());
// Statika: slike se nikad ne mijenjaju (imena imaju timestamp) pa se smiju dugo keširati;
// JSON podaci se uvijek provjeravaju da se promjene (npr. brisanje) odmah vide.
// .well-known (npr. AutoSSL / ACME provjera) ostaje dostupan kao i prije
app.use('/.well-known', express.static(path.join(__dirname, '.well-known')));
app.use(require('./lib/share-preview'));
app.use(express.static(__dirname, {
    dotfiles: 'ignore',
    setHeaders: (res, filePath) => {
        if (/\.(jpe?g|png|gif|webp|svg|ico)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=2592000');
        } else if (/\.json$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache');
        }
    }
}));

// Kontrolna ruta - otvori /api/version u pregledniku da provjeriš vrti li se novi kod
app.get('/api/version', (req, res) => {
    res.json({
        version: 'update-routes-v1',
        file: __filename,
        started: new Date().toISOString(),
        display: displayCopies.status
    });
});

// Storage configuration for Multer (Gallery Uploads)
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'galerija-slika/')
    },
    filename: function (req, file, cb) {
        cb(null, Date.now() + '-' + safeName(file.originalname))
    }
});

// Samo slike (bez SVG-a, koji može sadržavati skriptu); ime datoteke bez opasnih znakova
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|bmp|tiff?)$/i;
function safeName(name) {
    return String(name || 'datoteka').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '_').slice(-120);
}
function imageFilter(req, file, cb) {
    if (file.fieldname === 'thumb' || file.fieldname === 'thumbs') return cb(null, true); // provjerava storeThumb
    if (/^image\//.test(file.mimetype) && file.mimetype !== 'image/svg+xml' && IMAGE_EXT.test(file.originalname)) return cb(null, true);
    cb(httpError(400, 'Dopuštene su samo slike (JPG, PNG, GIF, WebP...).'));
}
function httpError(status, message) {
    const e = new Error(message);
    e.status = status;
    return e;
}
const IMAGE_LIMITS = { fileSize: 64 * 1024 * 1024, files: 8, fields: 20 };

const upload = multer({ storage: storage, fileFilter: imageFilter, limits: IMAGE_LIMITS });

// Thumbnailovi: preglednik ih generira pri uploadu (canvas, JPEG) i šalje uz original.
// Sprema se kao <mapa-slike>/thumbs/<ime-bez-ekstenzije>.jpg - frontend putanju izvodi iz src-a.
const THUMB_MAX_BYTES = 1024 * 1024;

function thumbPathFor(imagePath) {
    const dir = path.join(path.dirname(imagePath), 'thumbs');
    const name = path.basename(imagePath).replace(/\.[^.]+$/, '') + '.jpg';
    return path.join(dir, name);
}

function storeThumb(imageFile, thumbFile) {
    // Uz thumbnail ide i kopija za prikaz u lightboxu (radi je server, u pozadini)
    if (imageFile) displayCopies.queueDisplayCopy(path.resolve(__dirname, imageFile.path));
    if (!thumbFile) return;
    try {
        if (!imageFile || thumbFile.size > THUMB_MAX_BYTES || thumbFile.mimetype !== 'image/jpeg') {
            fs.unlinkSync(thumbFile.path);
            return;
        }
        const target = thumbPathFor(imageFile.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.renameSync(thumbFile.path, target);
    } catch (e) {
        console.error('Ne mogu spremiti thumbnail:', e.message);
    }
}

// Obriši sliku, njezin thumbnail i kopiju za prikaz, ali samo unutar dopuštene mape
function deleteImageFile(src, allowedDir) {
    const filePath = path.join(__dirname, String(src).replace(/^\/+/, ''));
    if (!filePath.startsWith(allowedDir + path.sep)) return;
    [filePath, thumbPathFor(filePath), displayCopies.displayPathFor(filePath)].forEach(f => {
        try {
            if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch (e) {
            console.error('Ne mogu obrisati datoteku:', e.message);
        }
    });
}

// Prijava / odjava / provjera sesije / promjena lozinke (lib/auth.js)
auth.install(app);

// Activities API
const ACTIVITIES_FILE = path.join(__dirname, 'data', 'aktivnosti.json');
const RADOVI_FILE = path.join(__dirname, 'data', 'radovi.json');

// Storage for Radovi (PDFs)
const radoviStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = 'radovi-files/';
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        // Safe filename
        const cleanName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
        cb(null, Date.now() + '-' + cleanName);
    }
});

const radoviUpload = multer({
    storage: radoviStorage,
    limits: { fileSize: 100 * 1024 * 1024, files: 1, fields: 20 },
    fileFilter: function (req, file, cb) {
        // Samo PDF. Tip šalje preglednik pa mu se ne vjeruje: o nastavku ovisi kako će se datoteka posluživati.
        if (file.mimetype === 'application/pdf' && /\.pdf$/i.test(file.originalname)) return cb(null, true);
        cb(httpError(400, 'Dopuštene su samo PDF datoteke.'));
    }
});

// Storage for activity images
const activityImageStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = 'aktivnosti-slike/';
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        cb(null, Date.now() + '-' + safeName(file.originalname));
    }
});

// Aktivnost: do 10 slika (+ 10 sličica koje radi preglednik)
const MAX_ACTIVITY_IMAGES = 10;
const activityUpload = multer({
    storage: activityImageStorage,
    fileFilter: imageFilter,
    limits: { fileSize: IMAGE_LIMITS.fileSize, files: MAX_ACTIVITY_IMAGES * 2, fields: 40 }
});
const activityFields = activityUpload.fields([
    { name: 'images', maxCount: MAX_ACTIVITY_IMAGES },
    { name: 'thumbs', maxCount: MAX_ACTIVITY_IMAGES }
]);

/* Glavna slika (prikazuje se na kartici) je uvijek prva u popisu.
   mainImage = putanja postojeće slike ili "new:<i>" za i-tu novu uploadanu sliku. */
function applyMainImage(images, mainImage, newImages) {
    if (!mainImage) return images;
    const main = String(mainImage);
    const pick = main.startsWith('new:') ? newImages[parseInt(main.slice(4), 10)] : main;
    const i = pick ? images.indexOf(pick) : -1;
    if (i > 0) {
        images.splice(i, 1);
        images.unshift(pick);
    }
    return images;
}

// Spremi thumbnailove (i-ti thumb pripada i-toj slici) i vrati web putanje slika
function collectActivityImages(req) {
    const files = (req.files && req.files.images) || [];
    const thumbs = (req.files && req.files.thumbs) || [];
    files.forEach((f, i) => storeThumb(f, thumbs[i]));
    thumbs.slice(files.length).forEach(t => storeThumb(null, t));
    return files.map(f => '/aktivnosti-slike/' + f.filename);
}

app.get('/api/aktivnosti', (req, res) => {
    fs.readFile(ACTIVITIES_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error(err);
            return res.status(500).send('Error reading data');
        }
        res.send(data || '[]');
    });
});

// Neobavezni EN/IT prijevodi (aktivnosti i preuzimanja). Prazna vrijednost briše prijevod.
function applyTranslations(target, body, fields) {
    fields.forEach(key => {
        if (body[key] === undefined) return;
        const value = String(body[key]);
        if (value.trim() === '') delete target[key];
        else target[key] = value;
    });
}
const ACTIVITY_TRANSLATIONS = ['title_en', 'content_en', 'title_it', 'content_it'];
const DOWNLOAD_TRANSLATIONS = ['title_en', 'description_en', 'title_it', 'description_it'];

// Activity with images (up to MAX_ACTIVITY_IMAGES)
app.post('/api/aktivnosti', activityFields, (req, res) => {
    const { title, content, date, year } = req.body;
    const images = collectActivityImages(req).slice(0, MAX_ACTIVITY_IMAGES);
    applyMainImage(images, req.body.mainImage, images.slice());

    const newActivity = {
        id: Date.now(),
        year: parseInt(year) || new Date().getFullYear(),
        title: title,
        date: date || new Date().toLocaleDateString('hr-HR'),
        content: content,
        images: images
    };
    applyTranslations(newActivity, req.body, ACTIVITY_TRANSLATIONS);

    fs.readFile(ACTIVITIES_FILE, 'utf8', (err, data) => {
        let activities = [];
        if (!err && data) {
            try {
                activities = JSON.parse(data);
            } catch (e) {
                console.error("Error parsing JSON", e);
            }
        }

        activities.unshift(newActivity); // Add to top

        fs.writeFile(ACTIVITIES_FILE, JSON.stringify(activities, null, 2), (err) => {
            if (err) {
                return res.status(500).send('Error writing data');
            }
            res.json({ success: true, activity: newActivity });
        });
    });
});

// ==================== NOVO: Uređivanje aktivnosti ====================
// Frontend šalje: title, content, date, year, keepImages (JSON niz putanja) + nove datoteke pod "images"
// Registrirano na dvije rute jer neki hostinzi (cPanel/LiteSpeed) blokiraju PUT.
function updateActivityHandler(req, res) {
    const activityId = req.params.id;

    fs.readFile(ACTIVITIES_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).json({ success: false, message: 'Error reading data' });
        }

        let activities = [];
        try {
            activities = JSON.parse(data);
        } catch (e) {
            return res.status(500).json({ success: false, message: 'Error parsing data' });
        }

        // Usporedba kao string - radi i ako su id-evi u JSON-u brojevi i ako su tekst
        const index = activities.findIndex(a => String(a.id) === String(activityId));
        if (index === -1) {
            console.warn('UPDATE: aktivnost nije pronadena, id =', activityId,
                '| prvih par postojecih id-eva:', activities.map(a => a.id).slice(0, 5));
            return res.status(404).json({ success: false, message: 'Activity not found (id ' + activityId + ')' });
        }

        const activity = activities[index];
        const oldImages = Array.isArray(activity.images) ? activity.images : [];

        // Koje postojeće slike zadržavamo
        let keepImages = oldImages;
        if (req.body.keepImages) {
            try {
                const parsed = JSON.parse(req.body.keepImages);
                if (Array.isArray(parsed)) keepImages = parsed;
            } catch (e) {
                console.warn('Neispravan keepImages, zadržavam sve slike');
            }
        }

        // Obriši s diska slike koje je korisnik uklonio
        const imagesDir = path.join(__dirname, 'aktivnosti-slike');
        oldImages
            .filter(src => !keepImages.includes(src))
            .forEach(src => deleteImageFile(src, imagesDir));

        // Nove uploadane slike
        const newImages = collectActivityImages(req);

        // Ažuriraj polja
        if (req.body.title !== undefined) activity.title = req.body.title;
        if (req.body.content !== undefined) activity.content = req.body.content;
        if (req.body.date !== undefined) activity.date = req.body.date;
        if (req.body.year !== undefined && req.body.year !== '') {
            activity.year = parseInt(req.body.year) || activity.year;
        }
        applyTranslations(activity, req.body, ACTIVITY_TRANSLATIONS);
        activity.images = applyMainImage(keepImages.concat(newImages), req.body.mainImage, newImages)
            .slice(0, MAX_ACTIVITY_IMAGES);

        activities[index] = activity;

        fs.writeFile(ACTIVITIES_FILE, JSON.stringify(activities, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ success: false, message: 'Error writing data' });
            }
            res.json({ success: true, activity: activity });
        });
    });
}

// Glavna ruta koju koristi frontend (POST radi svugdje)
app.post('/api/aktivnosti/:id/update', activityFields, updateActivityHandler);
// Alternativa, ako hosting dopušta PUT
app.put('/api/aktivnosti/:id', activityFields, updateActivityHandler);

// Brisanje preko POST-a (za hostinge koji blokiraju DELETE)
app.post('/api/aktivnosti/:id/delete', (req, res) => {
    fs.readFile(ACTIVITIES_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).json({ success: false, message: 'Error reading data' });
        }

        let activities = [];
        try {
            activities = JSON.parse(data);
        } catch (e) {
            return res.status(500).json({ success: false, message: 'Error parsing data' });
        }

        const initialLength = activities.length;
        activities = activities.filter(a => String(a.id) !== String(req.params.id));

        if (activities.length === initialLength) {
            return res.status(404).json({ success: false, message: 'Activity not found' });
        }

        fs.writeFile(ACTIVITIES_FILE, JSON.stringify(activities, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ success: false, message: 'Error writing data' });
            }
            res.json({ success: true });
        });
    });
});

// Gallery Upload
app.post('/api/upload', upload.single('image'), (req, res) => {
    if (!req.file) {
        return res.status(400).send('No file uploaded.');
    }
    res.json({ success: true, filename: req.file.filename });
});

// Delete Activity
app.delete('/api/aktivnosti/:id', (req, res) => {
    const activityId = parseInt(req.params.id);

    fs.readFile(ACTIVITIES_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).send('Error reading data');
        }

        let activities = [];
        try {
            activities = JSON.parse(data);
        } catch (e) {
            return res.status(500).send('Error parsing data');
        }

        const initialLength = activities.length;
        activities = activities.filter(a => a.id !== activityId);

        if (activities.length === initialLength) {
            return res.status(404).json({ success: false, message: 'Activity not found' });
        }

        fs.writeFile(ACTIVITIES_FILE, JSON.stringify(activities, null, 2), (err) => {
            if (err) {
                return res.status(500).send('Error writing data');
            }
            res.json({ success: true });
        });
    });
});

// Gallery API
const GALLERY_FILE = path.join(__dirname, 'data', 'galerija.json');

app.get('/api/galerija', (req, res) => {
    fs.readFile(GALLERY_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.json({ povijest: [], astrofotografija: {} });
        }
        res.json(JSON.parse(data));
    });
});

// Gallery upload with category support
// Top-level gallery categories (not astrofotografija subcategories)
const topLevelCategories = ['povijest', 'posjete', 'ostalo'];
const GALLERY_CATEGORY = /^[a-z0-9][a-z0-9-]{0,40}$/;

const galleryStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        const category = req.body.category || 'povijest';
        // Kategorija ide u putanju - samo mala slova, brojke i crtica (bez ../)
        if (!GALLERY_CATEGORY.test(category)) return cb(httpError(400, 'Neispravna kategorija.'));
        let dir = 'galerija/';

        if (topLevelCategories.includes(category)) {
            dir += category + '/';
        } else {
            dir += 'astrofotografija/' + category + '/';
        }

        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        // Filter smije imati isto ime kao glavna slika - ne smije je prepisati
        cb(null, Date.now() + '-' + (file.fieldname === 'overlay' ? 'filter-' : '') + safeName(file.originalname));
    }
});

const galleryUpload = multer({ storage: galleryStorage, fileFilter: imageFilter, limits: IMAGE_LIMITS });

app.post('/api/galerija/upload', galleryUpload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'thumb', maxCount: 1 },
    { name: 'overlay', maxCount: 1 }
]), (req, res) => {
    req.file = req.files && req.files.image && req.files.image[0];
    const thumbFile = req.files && req.files.thumb && req.files.thumb[0];
    // Neobavezna druga slika (filter/oznake) koja se u lightboxu preklapa preko glavne
    const overlayFile = req.files && req.files.overlay && req.files.overlay[0];
    if (!req.file) {
        storeThumb(null, thumbFile);
        if (overlayFile) fs.unlink(overlayFile.path, () => {});
        return res.status(400).json({ success: false, message: 'No file uploaded' });
    }
    storeThumb(req.file, thumbFile);
    if (overlayFile) storeThumb(overlayFile, null);

    const category = req.body.category || 'povijest';
    const description = req.body.description || '';
    const filename = req.file.filename;

    let imagePath;
    if (topLevelCategories.includes(category)) {
        imagePath = '/galerija/' + category + '/' + filename;
    } else {
        imagePath = '/galerija/astrofotografija/' + category + '/' + filename;
    }

    // Update galerija.json
    fs.readFile(GALLERY_FILE, 'utf8', (err, data) => {
        let gallery = { povijest: [], astrofotografija: {}, posjete: [], ostalo: [] };
        if (!err) {
            gallery = JSON.parse(data);
        }

        const newImage = { src: imagePath, description: description };
        if (overlayFile) {
            newImage.overlay = imagePath.replace(/[^/]+$/, overlayFile.filename);
            const label = String(req.body.overlayLabel || '').trim().slice(0, 40);
            if (label) newImage.overlayLabel = label;
        }

        if (topLevelCategories.includes(category)) {
            if (!gallery[category]) {
                gallery[category] = [];
            }
            gallery[category].push(newImage);
        } else {
            if (!gallery.astrofotografija[category]) {
                gallery.astrofotografija[category] = [];
            }
            gallery.astrofotografija[category].push(newImage);
        }

        fs.writeFile(GALLERY_FILE, JSON.stringify(gallery, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ success: false });
            }
            res.json({ success: true, filename: filename, path: imagePath });
        });
    });
});

// ==================== RADOVI API ====================



// Get all radovi
app.get('/api/radovi', (req, res) => {
    fs.readFile(RADOVI_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error(err);
            return res.json([]);
        }
        try {
            res.json(JSON.parse(data));
        } catch (e) {
            res.json([]);
        }
    });
});

const RADOVI_VRSTE = ['znanstveni', 'natjecateljski', 'strucni', 'ostalo'];

// Polja rada iz obrasca (novi rad i uređivanje); null ako unos nije ispravan.
// Pri uređivanju PDF ostaje isti ako nije poslan novi.
function radIzObrasca(req, stari) {
    const { title, authors, year, link, type, vrsta } = req.body || {};
    const tekst = v => (typeof v === 'string' ? v.trim() : '');
    const rad = { title: tekst(title), authors: tekst(authors), year: Number(year), vrsta };
    if (req.file) {
        rad.link = 'radovi-files/' + req.file.filename;
        rad.type = 'pdf';
    } else if (type === 'pdf') {
        if (!stari || stari.type !== 'pdf') return null;
        rad.link = stari.link;
        rad.type = 'pdf';
    } else {
        rad.link = tekst(link);
        rad.type = 'link';
        if (!/^https?:\/\//i.test(rad.link)) return null;
    }
    const ispravno = rad.title && rad.authors && RADOVI_VRSTE.includes(vrsta)
        && Number.isInteger(rad.year) && rad.year >= 1500 && rad.year <= 2200;
    return ispravno ? rad : null;
}

function odbijRad(req, res, status) {
    if (req.file) fs.unlink(req.file.path, () => {});
    res.status(status).json({ success: false });
}

// Upload Rad (PDF or Link)
app.post('/api/radovi/upload', radoviUpload.single('file'), (req, res) => {
    const polja = radIzObrasca(req);
    if (!polja) return odbijRad(req, res, 400);
    try {
        const radovi = JSON.parse(fs.readFileSync(RADOVI_FILE, 'utf8'));
        const rad = { id: Date.now(), abstract: '', ...polja, dateAdded: new Date().toLocaleDateString('hr-HR') };
        fs.writeFileSync(RADOVI_FILE, JSON.stringify([rad, ...radovi], null, 2));
        res.json({ success: true, rad });
    } catch (e) {
        console.error('Error saving paper:', e);
        odbijRad(req, res, 500);
    }
});

app.put('/api/radovi/:id', radoviUpload.single('file'), (req, res) => {
    try {
        const radovi = JSON.parse(fs.readFileSync(RADOVI_FILE, 'utf8'));
        const rad = radovi.find(r => r.id === Number(req.params.id));
        if (!rad) return odbijRad(req, res, 404);
        const polja = radIzObrasca(req, rad);
        if (!polja) return odbijRad(req, res, 400);
        Object.assign(rad, polja);
        fs.writeFileSync(RADOVI_FILE, JSON.stringify(radovi, null, 2));
        res.json({ success: true, rad });
    } catch (e) {
        console.error('Error updating paper:', e);
        odbijRad(req, res, 500);
    }
});

// Osobe za filtriranje radova: samo članovi društva, uređuje ih administrator na radovi.html.
// Nikad se ne pune iz autora radova. Dok datoteke nema, vrijedi početni popis.
const RADOVI_OSOBE_FILE = path.join(__dirname, 'data', 'radovi-osobe.json');
const RADOVI_POVIJESNI = ['J. Palisa', 'E. Herdliczka', 'von Jüptner', 'F. Laschober', 'I. Benko von Boinik', 'W. von Kesslitz', 'K. Mysz', 'K. Koss', 'E. Marchetti', 'Hydrographisches Amt'];
const RADOVI_OSOBE_POCETNE = ['D. Šegon', 'M. Šegon', 'A. Perkov', 'I. Vrsaljko', 'S. Baressi Šegota', ...RADOVI_POVIJESNI]
    .map((name, i) => ({ id: i + 1, name, povijesna: RADOVI_POVIJESNI.includes(name) }));

// Neispravna datoteka baca grešku, da je sljedeći unos ne prebriše početnim popisom
function readRadoviOsobe() {
    if (!fs.existsSync(RADOVI_OSOBE_FILE)) return RADOVI_OSOBE_POCETNE;
    const osobe = JSON.parse(fs.readFileSync(RADOVI_OSOBE_FILE, 'utf8'));
    if (!Array.isArray(osobe)) throw new Error('radovi-osobe.json nije popis');
    return osobe;
}

app.get('/api/radovi-osobe', (req, res) => {
    try {
        res.json(readRadoviOsobe());
    } catch (e) {
        console.error('Error reading radovi-osobe:', e);
        res.status(500).json({ success: false });
    }
});

app.post('/api/radovi-osobe', (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.length > 80) return res.status(400).json({ success: false });
    try {
        const osobe = readRadoviOsobe();
        if (osobe.some(o => o.name.localeCompare(name, 'hr', { sensitivity: 'accent' }) === 0)) {
            return res.status(409).json({ success: false });
        }
        const osoba = { id: Date.now(), name, povijesna: req.body.povijesna === true };
        fs.writeFileSync(RADOVI_OSOBE_FILE, JSON.stringify([...osobe, osoba], null, 2));
        res.json({ success: true, osoba });
    } catch (e) {
        console.error('Error saving radovi-osobe:', e);
        res.status(500).json({ success: false });
    }
});

app.delete('/api/radovi-osobe/:id', (req, res) => {
    try {
        const osobe = readRadoviOsobe();
        const ostale = osobe.filter(o => o.id !== Number(req.params.id));
        if (ostale.length === osobe.length) return res.status(404).json({ success: false });
        fs.writeFileSync(RADOVI_OSOBE_FILE, JSON.stringify(ostale, null, 2));
        res.json({ success: true });
    } catch (e) {
        console.error('Error saving radovi-osobe:', e);
        res.status(500).json({ success: false });
    }
});

// ==================== SERVISI API ====================

const SERVISI_FILE = path.join(__dirname, 'data', 'servisi.json');

// Get all services
app.get('/api/servisi', (req, res) => {
    fs.readFile(SERVISI_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error(err);
            return res.json([]);
        }
        try {
            res.json(JSON.parse(data));
        } catch (e) {
            res.json([]);
        }
    });
});

// Add new service
app.post('/api/servisi', (req, res) => {
    const { title, url, type } = req.body;

    const newService = {
        id: Date.now(),
        title: title || 'Novi servis',
        url: url,
        type: type || 'iframe', // iframe or image
        dateAdded: new Date().toISOString()
    };

    fs.readFile(SERVISI_FILE, 'utf8', (err, data) => {
        let services = [];
        if (!err && data) {
            try {
                services = JSON.parse(data);
            } catch (e) { console.error(e); }
        }

        services.push(newService);

        fs.writeFile(SERVISI_FILE, JSON.stringify(services, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ success: false });
            }
            res.json({ success: true, service: newService });
        });
    });
});

// Delete Rad
app.delete('/api/radovi/:id', (req, res) => {
    const radId = parseInt(req.params.id);

    fs.readFile(RADOVI_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).send('Error reading data');
        }

        let radovi = [];
        try {
            radovi = JSON.parse(data);
        } catch (e) {
            return res.status(500).send('Error parsing data');
        }

        const initialLength = radovi.length;
        radovi = radovi.filter(r => r.id !== radId);

        if (radovi.length === initialLength) {
            return res.status(404).json({ success: false, message: 'Paper not found' });
        }

        fs.writeFile(RADOVI_FILE, JSON.stringify(radovi, null, 2), (err) => {
            if (err) {
                return res.status(500).send('Error writing data');
            }
            res.json({ success: true });
        });
    });
});

// Update Gallery Image description
// Kao i kod brisanja, slika se traži po normaliziranoj putanji u svim kategorijama.
// Ako se pošalje samo tekst, mijenja se hrvatski opis, a postojeći prijevodi ostaju.
app.post('/api/galerija/update', (req, res) => {
    const normalize = p => String(p || '').replace(/^\/+/, '');
    const target = normalize(req.body && req.body.src);
    const raw = req.body && req.body.description;
    if (!target) {
        return res.status(400).json({ success: false, message: 'Missing src' });
    }

    // Opis je ili običan tekst (samo hrvatski) ili objekt {hr, en, it}
    const clean = v => String(v || '').trim();
    const incoming = raw && typeof raw === 'object'
        ? { hr: clean(raw.hr), en: clean(raw.en), it: clean(raw.it) }
        : { hr: clean(raw) };

    fs.readFile(GALLERY_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).json({ success: false });
        }

        let gallery;
        try {
            gallery = JSON.parse(data);
        } catch (e) {
            return res.status(500).json({ success: false });
        }

        let updated = null;
        let updatedLabel = '';
        const updateList = list => {
            if (!Array.isArray(list)) return;
            list.forEach(img => {
                if (normalize(img.src) !== target) return;
                const current = img.description && typeof img.description === 'object'
                    ? img.description
                    : { hr: String(img.description || '') };
                const merged = Object.assign({}, current, incoming);
                // Bez prijevoda ostaje običan tekst, kao kod uploada
                img.description = (merged.en || merged.it) ? merged : merged.hr;
                updated = img.description;
                // Naziv druge verzije (uz slider); prazan naziv vraća zadani »Druga verzija«
                if (img.overlay && req.body && typeof req.body.overlayLabel === 'string') {
                    const label = req.body.overlayLabel.trim().slice(0, 40);
                    const cur = img.overlayLabel;
                    // Nepromijenjen hrvatski naziv zadržava postojeće prijevode ({hr, en, it})
                    if (cur && typeof cur === 'object' && cur.hr === label) { /* ostaje */ }
                    else if (label) img.overlayLabel = label;
                    else delete img.overlayLabel;
                }
                updatedLabel = img.overlayLabel || '';
            });
        };

        topLevelCategories.forEach(cat => updateList(gallery[cat]));
        Object.keys(gallery.astrofotografija || {}).forEach(cat => updateList(gallery.astrofotografija[cat]));

        if (updated === null) {
            return res.status(404).json({ success: false, message: 'Image not found' });
        }

        fs.writeFile(GALLERY_FILE, JSON.stringify(gallery, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ success: false });
            }
            res.json({ success: true, description: updated, overlayLabel: updatedLabel });
        });
    });
});

// Delete Gallery Image
// U galerija.json starije slike imaju putanju bez vodeće kose crte ("galerija/..."),
// a nove s njom ("/galerija/...") - uspoređuje se normalizirano. Kategorija se ne
// uzima zdravo za gotovo (prikaz "Sve" u astrofotografiji šalje "all"), nego se
// slika traži u svim kategorijama.
app.post('/api/galerija/delete', (req, res) => {
    const normalize = p => String(p || '').replace(/^\/+/, '');
    const target = normalize(req.body && req.body.src);
    if (!target) {
        return res.status(400).json({ success: false, message: 'Missing src' });
    }

    fs.readFile(GALLERY_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).json({ success: false });
        }

        let gallery;
        try {
            gallery = JSON.parse(data);
        } catch (e) {
            return res.status(500).json({ success: false });
        }

        let removed = 0;
        const overlays = [];
        const filterList = list => {
            if (!Array.isArray(list)) return list;
            const kept = list.filter(img => {
                if (normalize(img.src) !== target) return true;
                if (img.overlay) overlays.push(img.overlay);
                return false;
            });
            removed += list.length - kept.length;
            return kept;
        };

        topLevelCategories.forEach(cat => { gallery[cat] = filterList(gallery[cat]); });
        Object.keys(gallery.astrofotografija || {}).forEach(cat => {
            gallery.astrofotografija[cat] = filterList(gallery.astrofotografija[cat]);
        });

        if (removed === 0) {
            return res.status(404).json({ success: false, message: 'Image not found' });
        }

        fs.writeFile(GALLERY_FILE, JSON.stringify(gallery, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ success: false });
            }
            deleteImageFile(target, path.join(__dirname, 'galerija'));
            overlays.forEach(o => deleteImageFile(o, path.join(__dirname, 'galerija')));
            res.json({ success: true });
        });
    });
});

// ==================== DOWNLOADS API ====================

const DOWNLOADS_FILE = path.join(__dirname, 'data', 'downloads.json');

// Storage for Downloadable Files
const downloadStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = 'downloads-files/';
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        // Safe filename
        const cleanName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
        cb(null, Date.now() + '-' + cleanName);
    }
});

// Preuzimanja: bilo koji dokument, ali ne datoteke koje bi preglednik izvršio na adip.hr
const DOWNLOAD_BLOCKED_EXT = /\.(html?|xhtml|shtml|svgz?|xml|xsl|js|mjs|php\d?|phtml|cgi|pl|py|sh|htaccess)$/i;
const downloadsUpload = multer({
    storage: downloadStorage,
    limits: { fileSize: 200 * 1024 * 1024, files: 1, fields: 20 },
    fileFilter: function (req, file, cb) {
        if (DOWNLOAD_BLOCKED_EXT.test(file.originalname)) return cb(httpError(400, 'Ova vrsta datoteke nije dopuštena.'));
        cb(null, true);
    }
});

// Podaci o učitanoj datoteci (novi unos i zamjena). multer ime čita kao latin1, pa se vraća u UTF-8.
function podaciDatoteke(file) {
    return {
        fileName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        filePath: 'downloads-files/' + file.filename,
        fileSize: (file.size / 1024 / 1024).toFixed(2) + ' MB',
        fileType: path.extname(file.filename).substring(1).toLowerCase()
    };
}

// Briše datoteku i njezinu sličicu; neuspjeh se samo zapiše (dev vs prod putanje)
function obrisiDatoteke({ filePath, thumbnailPath }) {
    const putanje = [filePath];
    if ((thumbnailPath || '').startsWith('downloads-files/thumbnails/')) putanje.push(thumbnailPath);
    putanje.forEach(p => {
        try {
            fs.rmSync(path.join(__dirname, p), { force: true });
        } catch (e) {
            console.error('Error deleting physical file:', e);
        }
    });
}

// Get all downloads
app.get('/api/downloads', (req, res) => {
    fs.readFile(DOWNLOADS_FILE, 'utf8', (err, data) => {
        if (err) {
            console.error(err);
            return res.json([]);
        }
        try {
            res.json(JSON.parse(data));
        } catch (e) {
            res.json([]);
        }
    });
});

// Upload Downloadable File
app.post('/api/downloads/upload', downloadsUpload.single('file'), async (req, res) => {
    const { title, description } = req.body;

    if (!req.file) {
        return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const fileExt = path.extname(req.file.filename).substring(1).toLowerCase();
    let thumbnailPath = '';

    // Generate thumbnail for PDF files using pdftoppm
    if (fileExt === 'pdf') {
        try {
            const pdfPath = path.join(__dirname, 'downloads-files', req.file.filename);
            const thumbnailDir = path.join(__dirname, 'downloads-files', 'thumbnails');

            // Ensure thumbnails directory exists
            if (!fs.existsSync(thumbnailDir)) {
                fs.mkdirSync(thumbnailDir, { recursive: true });
            }

            const outputName = req.file.filename.replace(/\.pdf$/i, '');
            const outputPrefix = path.join(thumbnailDir, outputName);

            // Use pdftoppm: -f 1 -l 1 = first page only, -png = PNG format, -scale-to 400 = width
            execSync(`pdftoppm -f 1 -l 1 -png -scale-to 400 "${pdfPath}" "${outputPrefix}"`, {
                stdio: 'pipe'
            });

            // pdftoppm creates files like outputName-1.png or outputName-01.png
            const possibleNames = [
                'downloads-files/thumbnails/' + outputName + '-1.png',
                'downloads-files/thumbnails/' + outputName + '-01.png'
            ];

            for (const testPath of possibleNames) {
                if (fs.existsSync(path.join(__dirname, testPath))) {
                    thumbnailPath = testPath;
                    break;
                }
            }
        } catch (err) {
            console.error('Error generating PDF thumbnail:', err);
            // Continue without thumbnail if generation fails
        }
    }

    const datoteka = podaciDatoteke(req.file);
    const newFile = {
        id: Date.now(),
        title: title || datoteka.fileName,
        description: description || '',
        ...datoteka,
        thumbnailPath: thumbnailPath, // New field for thumbnail
        dateAdded: new Date().toLocaleDateString('hr-HR'),
        uploadDateIso: new Date().toISOString()
    };
    applyTranslations(newFile, req.body, DOWNLOAD_TRANSLATIONS);

    fs.readFile(DOWNLOADS_FILE, 'utf8', (err, data) => {
        let downloads = [];
        if (!err && data) {
            try {
                downloads = JSON.parse(data);
            } catch (e) { console.error(e); }
        }

        downloads.unshift(newFile);

        fs.writeFile(DOWNLOADS_FILE, JSON.stringify(downloads, null, 2), (err) => {
            if (err) {
                return res.status(500).json({ success: false });
            }
            res.json({ success: true, file: newFile });
        });
    });
});

// Uredi naslov, opis i prijevode; nova datoteka je neobavezna i zamjenjuje staru.
// Id ostaje isti, pa poveznice »Podijeli« i dalje rade. Sličicu novog PDF-a šalje preglednik.
app.put('/api/downloads/:id', downloadsUpload.single('file'), (req, res) => {
    const odbij = status => {
        if (req.file) fs.unlink(req.file.path, () => {});
        res.status(status).json({ success: false });
    };
    const { title, description } = req.body || {};
    if (typeof title !== 'string' || !title.trim()) return odbij(400);
    try {
        const downloads = JSON.parse(fs.readFileSync(DOWNLOADS_FILE, 'utf8'));
        const entry = downloads.find(f => f.id === Number(req.params.id));
        if (!entry) return odbij(404);
        const stara = { ...entry };
        entry.title = title.trim();
        if (typeof description === 'string') entry.description = description.trim();
        applyTranslations(entry, req.body, DOWNLOAD_TRANSLATIONS);
        if (req.file) Object.assign(entry, podaciDatoteke(req.file), { thumbnailPath: '' });
        fs.writeFileSync(DOWNLOADS_FILE, JSON.stringify(downloads, null, 2));
        if (req.file) obrisiDatoteke(stara);
        res.json({ success: true, file: entry });
    } catch (e) {
        console.error('Error updating download:', e);
        odbij(500);
    }
});

// Delete Download
app.delete('/api/downloads/:id', (req, res) => {
    const fileId = parseInt(req.params.id);

    fs.readFile(DOWNLOADS_FILE, 'utf8', (err, data) => {
        if (err) {
            return res.status(500).send('Error reading data'); // Consistent error handling
        }

        let downloads = [];
        try {
            downloads = JSON.parse(data);
        } catch (e) {
            return res.status(500).send('Error parsing data');
        }

        const initialLength = downloads.length;
        const fileToDelete = downloads.find(f => f.id === fileId);

        if (!fileToDelete) {
            return res.status(404).json({ success: false, message: 'File not found' });
        }

        downloads = downloads.filter(f => f.id !== fileId);

        fs.writeFile(DOWNLOADS_FILE, JSON.stringify(downloads, null, 2), (err) => {
            if (err) {
                return res.status(500).send('Error writing data');
            }

            obrisiDatoteke(fileToDelete);
            res.json({ success: true });
        });
    });
});

// Sličica PDF-a iscrtana u pregledniku (pdf.js, downloads.js). Hosting nema
// pdftoppm, pa preglednik prijavljenog urednika nakon uploada pošalje JPEG ovamo,
// a posjetitelji dobivaju gotovu malu sliku umjesto skidanja PDF-a.
// Prima se samo za postojeći PDF koji još nema sličicu, samo JPEG do 600 KB.
const downloadThumbUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 600 * 1024, files: 1, fields: 0, parts: 2 } // multer 2.1 s parts: 1 odbije i jednu datoteku
});

app.post('/api/downloads/:id/thumbnail', (req, res) => {
    downloadThumbUpload.single('thumbnail')(req, res, (uploadErr) => {
        if (uploadErr) return res.status(400).json({ success: false, message: 'Invalid upload' });
        const buf = req.file && req.file.buffer;
        // JPEG počinje s FF D8 FF
        if (!buf || buf.length < 100 || buf[0] !== 0xFF || buf[1] !== 0xD8 || buf[2] !== 0xFF) {
            return res.status(400).json({ success: false, message: 'JPEG required' });
        }

        let downloads;
        try {
            downloads = JSON.parse(fs.readFileSync(DOWNLOADS_FILE, 'utf8'));
        } catch (e) {
            return res.status(500).json({ success: false });
        }

        const fileId = parseInt(req.params.id, 10);
        const entry = downloads.find(f => f.id === fileId);
        if (!entry || String(entry.fileType).toLowerCase() !== 'pdf') {
            return res.status(404).json({ success: false });
        }
        if (entry.thumbnailPath && fs.existsSync(path.join(__dirname, entry.thumbnailPath))) {
            return res.status(409).json({ success: false, thumbnailPath: entry.thumbnailPath });
        }

        try {
            const thumbDir = path.join(__dirname, 'downloads-files', 'thumbnails');
            fs.mkdirSync(thumbDir, { recursive: true });
            const base = path.basename(entry.filePath).replace(/\.pdf$/i, '').replace(/[^a-zA-Z0-9._-]/g, '_');
            const rel = 'downloads-files/thumbnails/' + base + '-thumb.jpg';
            fs.writeFileSync(path.join(__dirname, rel), buf);
            entry.thumbnailPath = rel;
            fs.writeFileSync(DOWNLOADS_FILE, JSON.stringify(downloads, null, 2));
            res.json({ success: true, thumbnailPath: rel });
        } catch (e) {
            console.error('Error saving download thumbnail:', e);
            res.status(500).json({ success: false });
        }
    });
});

// Start Server
require('./tecaj/server/tecaj-api')(app);
require('./senzori/server/senzori-api')(app);
require('./lib/carmelo')(app);

// Nepostojeća adresa: stranica 404 u stilu weba (na jeziku iz putanje), API dobiva JSON
app.use((req, res) => {
    res.status(404);
    if (req.method !== 'GET' || req.path.startsWith('/api/') || !req.accepts('html')) {
        return res.json({ success: false, message: 'Not found' });
    }
    const lang = (req.path.match(/^\/(en|it)\//) || [])[1];
    res.sendFile(lang ? lang + '/404.html' : '404.html', { root: __dirname });
});

// Greške uploada (multer limiti, filtri) -> 400 JSON umjesto HTML stranice s greškom
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || (err instanceof multer.MulterError ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ success: false, message: status >= 500 ? 'Greška na serveru' : err.message });
});
app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
    // Pozadinski: kopije za prikaz za slike koje ih još nemaju (ne blokira zahtjeve)
    displayCopies.startBackfill(__dirname, ['galerija', 'aktivnosti-slike']);
});