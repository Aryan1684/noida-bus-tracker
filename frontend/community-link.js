(() => {
  const footer = document.querySelector("footer");
  if (!footer) return;
  const link = document.createElement("a");
  link.href = "./community.html";
  link.textContent = "What's New & Community";
  const section = document.createElement("p");
  section.append(link);
  footer.append(section);
})();
