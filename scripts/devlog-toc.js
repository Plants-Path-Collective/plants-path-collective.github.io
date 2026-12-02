/**
 * Devlog — índice lateral.
 * El HTML del índice lo genera scripts/build-devlogs.js; este archivo solo agrega:
 *  - abrir/cerrar con el botón (táctil y teclado), Esc y clic afuera
 *  - scroll suave al hacer clic en un título
 *  - resaltado del título visible mientras se hace scroll (scroll spy)
 * Abrir con el cursor cerca del borde derecho lo resuelve CSS (:hover).
 */
(() => {
    const toc = document.querySelector(".devlog-toc");
    if (!toc) return;

    const handle = toc.querySelector(".devlog-toc-handle");
    const links = [...toc.querySelectorAll(".devlog-toc-panel a[href^='#']")];
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // ---- Abrir / cerrar ----
    const setOpen = (open) => {
        toc.classList.toggle("open", open);
        handle.setAttribute("aria-expanded", String(open));
        handle.setAttribute("aria-label", open ? "Ocultar índice" : "Mostrar índice");
    };

    handle.addEventListener("click", () => setOpen(!toc.classList.contains("open")));

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            setOpen(false);
            if (toc.contains(document.activeElement)) document.activeElement.blur();
        }
    });

    document.addEventListener("click", (e) => {
        if (!toc.contains(e.target)) setOpen(false);
    });

    // ---- Scroll suave a cada título ----
    links.forEach((link) => {
        link.addEventListener("click", (e) => {
            const target = document.getElementById(link.getAttribute("href").slice(1));
            if (!target) return;

            e.preventDefault();
            target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
            history.replaceState(null, "", link.getAttribute("href"));

            // En táctil el panel tapa el contenido: se cierra al elegir
            if (window.matchMedia("(hover: none)").matches) setOpen(false);
        });
    });

    // ---- Scroll spy ----
    const byId = new Map(links.map((l) => [l.getAttribute("href").slice(1), l]));
    const headings = [...byId.keys()].map((id) => document.getElementById(id)).filter(Boolean);
    if (!headings.length || !("IntersectionObserver" in window)) return;

    const visible = new Set();

    const setActive = () => {
        // El primer título (en orden de documento) que esté en la zona de lectura
        const current = headings.find((h) => visible.has(h.id));
        if (!current) return;
        links.forEach((l) => l.classList.toggle("active", l === byId.get(current.id)));
    };

    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) visible.add(entry.target.id);
                else visible.delete(entry.target.id);
            });
            setActive();
        },
        { rootMargin: "-10% 0px -75% 0px" } // franja cerca de la parte superior de la pantalla
    );

    headings.forEach((h) => observer.observe(h));
})();
