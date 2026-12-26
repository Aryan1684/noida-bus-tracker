(() => {
  const results = document.querySelector('#nearby-results');
  if (!results) return;
  const idle = results.querySelector('.finder-idle');
  idle.querySelector('[data-search]').onclick = () => {
    const input = document.getElementById('placeSearch');
    input.focus({preventScroll:true});
    input.scrollIntoView({block:'center'});
  };
  idle.querySelector('[data-locate]').onclick = () => document.getElementById('finderLocationBtn').click();
})();

// The phone layout uses the page as the only scrolling list.
(() => {
  const nav = document.querySelector('.finder-jumps');
  if (!nav) return;
  const links = Array.from(nav.querySelectorAll('a'));
  const sections = links.map(a => document.querySelector(a.hash));
  const header = document.querySelector('.topbar');
  const count = document.getElementById('jumpCount');
  const list = document.getElementById('busList');
  const phone = matchMedia('(max-width:850px)');
  let scheduled = false;
  function refresh() {
    scheduled = false;
    if (!phone.matches) return;
    const line = nav.getBoundingClientRect().bottom + 22;
    let active = 0;
    sections.forEach((el,i) => { if (el.getBoundingClientRect().top <= line) active=i; });
    links.forEach((a,i) => {
      if (i === active) a.setAttribute('aria-current','location');
      else a.removeAttribute('aria-current');
    });
  }
  function schedule() {
    if (phone.matches && !scheduled) {
      scheduled = true;
      requestAnimationFrame(refresh);
    }
  }
  function measure() {
    document.documentElement.style.setProperty('--tracker-top',header.offsetHeight+'px');
    schedule();
  }
  function updateCount() {
    const total = list.childElementCount ? Number(list.dataset.total) || list.childElementCount : 0;
    count.hidden = !total;
    count.textContent = total > 99 ? '99+' : String(total);
    schedule();
  }
  new MutationObserver(updateCount).observe(list,{childList:true});
  new ResizeObserver(measure).observe(header);
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',measure,{passive:true});
  updateCount();
  measure();
})();
