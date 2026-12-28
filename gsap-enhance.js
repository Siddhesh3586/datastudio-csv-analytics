/* DataStudio motion — broadsheet press personality: masthead rules draw in,
   columns settle like fresh print. No-op without GSAP / reduced motion.
   Never hides content: only transform/opacity from visible state. */
(function () {
  if (!window.gsap || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var gsap = window.gsap;
  if (window.ScrollTrigger) gsap.registerPlugin(window.ScrollTrigger);

  gsap.from('.mast-title', { y: 26, opacity: 0, duration: 0.9, ease: 'power3.out' });
  gsap.from('.mast-nav a', { y: -8, opacity: 0, duration: 0.5, stagger: 0.06, ease: 'power2.out', delay: 0.25 });
  gsap.from('.lead-copy > *', { y: 18, opacity: 0, duration: 0.7, stagger: 0.08, ease: 'power3.out', delay: 0.15 });
  gsap.from('.ticker', { x: 24, opacity: 0, duration: 0.8, ease: 'power3.out', delay: 0.35 });
  gsap.from('.insights li', { x: 14, opacity: 0, duration: 0.55, stagger: 0.12, ease: 'power2.out', delay: 0.55 });

  if (window.ScrollTrigger) {
    gsap.utils.toArray('.section').forEach(function (sec) {
      gsap.from(sec.querySelectorAll('.profile-card, .figure, .table-scroll'), {
        y: 22, opacity: 0, duration: 0.65, stagger: 0.07, ease: 'power2.out',
        scrollTrigger: { trigger: sec, start: 'top 82%', once: true }
      });
    });
  }
})();
