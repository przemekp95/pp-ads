(() => {
  const key = "pp-lab-language";
  const query = new URLSearchParams(location.search).get("lang");
  let lang = query === "en" || query === "pl" ? query : null;
  try {
    if (lang) sessionStorage.setItem(key, lang);
    else lang = sessionStorage.getItem(key) === "en" ? "en" : "pl";
  } catch {
    lang ??= "pl";
  }
  document.documentElement.lang = lang;
  const en = lang === "en";
  window.tvText = (pl, english) => (en ? english : pl);
  if (en) {
    for (const el of document.querySelectorAll("[data-en]"))
      el.textContent = el.dataset.en;
    for (const el of document.querySelectorAll("[data-en-label]"))
      el.setAttribute("aria-label", el.dataset.enLabel);
    for (const a of document.querySelectorAll("nav a:not([download])"))
      a.search = "?lang=en";
  }
  const link = document.createElement("a");
  link.href = en ? "?lang=pl" : "?lang=en";
  link.lang = "en";
  link.textContent = en ? "Polish" : "English";
  document.querySelector("nav").append(link);
})();
