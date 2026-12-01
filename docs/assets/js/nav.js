const navigation = document.getElementById("main-nav");
const toggle = document.querySelector(".menu-toggle");
const mobileWidth = window.matchMedia("(max-width: 760px)");

function closeMenu(restoreFocus = false) {
  toggle.setAttribute("aria-expanded", "false");
  if (restoreFocus) toggle.focus();
}

if (navigation && toggle) {
  toggle.hidden = false;
  document.documentElement.classList.add("menu-ready");

  toggle.addEventListener("click", () => {
    const expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!expanded));
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
      closeMenu(true);
    }
  });
  document.addEventListener("pointerdown", event => {
    if (!navigation.contains(event.target) && !toggle.contains(event.target)) closeMenu();
  });
  document.addEventListener("focusin", event => {
    if (!navigation.contains(event.target) && !toggle.contains(event.target)) closeMenu();
  });

  navigation.addEventListener("click", event => {
    const link = event.target.closest("a");
    if (!link || !mobileWidth.matches) return;
    closeMenu();
    if (link.hash && link.pathname === location.pathname) {
      document.getElementById(link.hash.slice(1))?.focus({ preventScroll: true });
    }
  });
  mobileWidth.addEventListener("change", () => closeMenu());

  const links = [...navigation.querySelectorAll('a[href^="#"]')];
  if (links.length && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const fragment = "#" + entry.target.id;
        for (const link of links) {
          if (link.hash === fragment) link.setAttribute("aria-current", "location");
          else link.removeAttribute("aria-current");
        }
      }
    }, { rootMargin: "0px 0px -74% 0px" });
    for (const link of links) {
      const section = document.getElementById(link.hash.slice(1));
      if (section) observer.observe(section);
    }
  }
}
