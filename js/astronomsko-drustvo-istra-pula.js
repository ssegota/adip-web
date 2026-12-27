/* O nama: slike se otvaraju u lightboxu, gumbi za kopiranje podataka društva (funkcije iz main.js) */
document.addEventListener('DOMContentLoaded', () => {
    const cards = [...document.querySelectorAll('.image-card')];
    const images = cards.map(card => ({
        src: new URL(card.querySelector('img').getAttribute('src'), location.href).pathname,
        description: card.querySelector('.image-caption').textContent.trim()
    }));
    cards.forEach((card, i) => {
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.addEventListener('click', () => openLightbox(images, i, true));
        card.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            openLightbox(images, i, true);
        });
    });
    const shared = takeSharedImage(images.map(img => img.src));
    if (shared >= 0) openLightbox(images, shared, true);

    document.querySelectorAll('[data-copy]').forEach(value => {
        const text = value.textContent.trim();
        const label = tr({ hr: 'Kopiraj', en: 'Copy', it: 'Copia' });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'copy-btn';
        btn.setAttribute('aria-label', `${label}: ${value.dataset.copy} ${text}`);
        btn.innerHTML = '<span aria-live="polite"></span>';
        const status = btn.firstChild;
        status.textContent = label;
        let timer;
        btn.addEventListener('click', async () => {
            if (!await copyText(text)) {
                prompt(label + ':', text);
                return;
            }
            status.textContent = tr({ hr: 'Kopirano', en: 'Copied', it: 'Copiato' });
            clearTimeout(timer);
            timer = setTimeout(() => { status.textContent = label; }, 2000);
        });
        value.after(btn);
    });
});
