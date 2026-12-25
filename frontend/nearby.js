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
