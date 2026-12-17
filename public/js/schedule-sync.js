(function () {
  const form = document.getElementById('schedule-sync-form');
  const progress = document.getElementById('schedule-sync-progress');
  const button = document.getElementById('schedule-sync-button');
  if (!form || !progress || !button || button.dataset.configured !== 'true') return;
  let wasRunning = progress.dataset.running === 'true';
  let stopped = false;
  let failures = 0;
  form.addEventListener('submit', function () {
    button.disabled = true;
    progress.hidden = false;
  });
  async function poll() {
    if (stopped) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch('/admin/schedule-sync/status', { headers: { Accept: 'application/json' }, cache: 'no-store', signal: controller.signal });
      if (!response.ok || response.redirected) throw new Error('Status unavailable');
      const status = await response.json();
      if (typeof status.running !== 'boolean') throw new Error('Invalid status');
      failures = 0;
      if (wasRunning && !status.running) {
        stopped = true;
        window.location.reload();
        return;
      }
      wasRunning = status.running;
      progress.hidden = !status.running;
      button.disabled = status.running;
      document.getElementById('schedule-sync-progress-title').textContent = 'Sync jadwal sedang berjalan';
      document.getElementById('schedule-sync-progress-text').textContent = 'Mengambil dan memproses Google Sheet. Anda boleh meninggalkan halaman ini; proses tetap berjalan.';
    } catch (err) {
      failures += 1;
      if (failures >= 3) {
        progress.hidden = false;
        document.getElementById('schedule-sync-progress-title').textContent = 'Status sync belum dapat diperiksa';
        document.getElementById('schedule-sync-progress-text').textContent = 'Koneksi status terganggu. Muat ulang halaman untuk melihat hasil terbaru; proses di server tetap berjalan.';
      }
    } finally {
      clearTimeout(timer);
      if (!stopped) setTimeout(poll, 3000);
    }
  }
  window.addEventListener('pagehide', () => { stopped = true; });
  poll();
})();
