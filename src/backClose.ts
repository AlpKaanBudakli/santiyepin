/*
 * Telefonun geri tuşu (ve tarayıcının geri düğmesi) önce açık pencereyi kapatsın, sayfayı değiştirmesin.
 *
 * Alttan açılan her pencere (.sheet-back) açıldığında geçmişe aynı adresle bir adım eklenir. Geri tuşu bu
 * adımı tüketir ve en üstteki pencereyi kapatır.
 * Pencere ✕ / boşluk / Esc ile kapanırsa geçmişe dokunulmaz (sayfa geçişleriyle çakışma olmasın). Geride
 * kalan aynı adresli adıma geri tuşuyla gelinirse ekranda bir şey değişmeyeceği için bir adım daha geri
 * gidilir; kullanıcı için geri tuşu yine tek basışta önceki sayfaya döner.
 */
const SEL = '.sheet-back'
let pushed = 0 // bu sayfada açık pencereler için eklenen, henüz tüketilmemiş adım
let lastHref = ''

const open = () => document.querySelectorAll(SEL).length

function sync() {
  const n = open()
  while (pushed < n) {
    history.pushState({ spSheet: true }, '')
    pushed++
  }
  if (pushed > n) pushed = n
}

export function startBackClose() {
  if (typeof window === 'undefined' || !window.history?.pushState) return
  lastHref = location.href
  new MutationObserver(sync).observe(document.body, { childList: true, subtree: true })
  window.addEventListener('popstate', () => {
    const same = location.href === lastHref
    lastHref = location.href
    if (pushed > 0) {
      // Geri tuşu: en üstteki pencereyi, boşluğa dokunulmuş gibi kapat
      pushed--
      const backs = document.querySelectorAll<HTMLElement>(SEL)
      backs[backs.length - 1]?.click()
      return
    }
    // Kapanmış bir pencereden kalan, aynı adresli boş adım: görünür bir şey değişmez, bir adım daha geri
    if (same) history.back()
  })
  window.addEventListener('hashchange', () => {
    lastHref = location.href
    // Pencere açıkken başka sayfaya geçildiyse (pencere hâlâ açıksa yeni sayfa için yeniden eklenir)
    pushed = 0
    queueMicrotask(sync)
  })
}
