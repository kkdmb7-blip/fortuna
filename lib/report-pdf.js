/**
 * 종합 리포트 PDF — 밤하늘 먹빛 디자인 (2026-12-09 디자인, 2026-12-22 종합 리포트용으로 정리)
 * 글 모양: "> 한 줄" = 장의 핵심 문장, "### " = 작은 제목, 빈 줄 = 문단.
 * 한글 글꼴은 서버(크롬)에 없어서 웹 글꼴을 불러온 뒤 PDF 로 찍는다.
 */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STEM_EL = {
  갑: '목', 을: '목', 병: '화', 정: '화', 무: '토', 기: '토', 경: '금', 신: '금', 임: '수', 계: '수',
  甲: '목', 乙: '목', 丙: '화', 丁: '화', 戊: '토', 己: '토', 庚: '금', 辛: '금', 壬: '수', 癸: '수',
};
const BRANCH_EL = {
  자: '수', 축: '토', 인: '목', 묘: '목', 진: '토', 사: '화', 오: '화', 미: '토', 신: '금', 유: '금', 술: '토', 해: '수',
  子: '수', 丑: '토', 寅: '목', 卯: '목', 辰: '토', 巳: '화', 午: '화', 未: '토', 申: '금', 酉: '금', 戌: '토', 亥: '수',
};
const EL_CLASS = { 목: 'e-wood', 화: 'e-fire', 토: 'e-earth', 금: 'e-metal', 수: 'e-water' };
const elCell = (ch, map) => {
  const el = map[ch];
  return `<div class="pv${el ? ' ' + EL_CLASS[el] : ''}">${esc(ch)}</div>`;
};
function pillarTable(pl) {
  let o = pl; try { if (typeof pl === 'string') o = JSON.parse(pl); } catch { return ''; }
  if (!o || !o.day) return '';
  const cols = [['시주', o.hour], ['일주', o.day], ['월주', o.month], ['연주', o.year]];
  const cards = cols.map(([k, v]) => {
    const t = String(v || '-');
    return `<div class="pl${k === '일주' ? ' me' : ''}"><div class="pk">${k}</div>`
      + elCell(t.charAt(0), STEM_EL) + elCell(t.charAt(1), BRANCH_EL) + `</div>`;
  }).join('');
  // 색만 칠하면 무슨 뜻인지 알 수 없어서 아래에 작은 풀이를 붙인다
  const key = ['목', '화', '토', '금', '수']
    .map(e => `<span class="${EL_CLASS[e]}">${e}</span>`).join('<i>·</i>');
  return `<div class="pillars">${cards}</div><div class="el-key">${key}</div>`;
}


function body(text) {
  const out = []; let para = [];
  const flush = () => { if (para.length) out.push(`<p>${para.map(esc).join('<br>')}</p>`); para = []; };
  for (const line of String(text).split('\n').map(x => x.trim())) {
    if (!line) flush();
    else if (line.startsWith('#')) { flush(); out.push(`<h3>${esc(line.replace(/^#+\s*/, ''))}</h3>`); }
    else if (line.startsWith('>')) { flush(); out.push(`<div class="key">${esc(line.replace(/^>\s*/, ''))}</div>`); }
    else para.push(line);
  }
  flush();
  return out.join('\n');
}

/** d: { name, birth, date, show:{pillars}, chapters:[{title,text}], svg } */
export function reportHtml(d) {
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.css">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Symbols&family=Noto+Sans+Symbols+2&family=Noto+Sans+KR:wght@400;600&family=Noto+Serif+KR:wght@400;700&display=block">
<style>
@font-face{font-family:'MB','Noto Serif KR',serif;font-weight:400;src:url(https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/MaruBuri-Regular.woff2) format('woff2');}
@font-face{font-family:'MB','Noto Serif KR',serif;font-weight:700;src:url(https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/MaruBuri-Bold.woff2) format('woff2');}
*{box-sizing:border-box}
html,body{margin:0;background:#12151f;color:#ece4d2;font-family:'Pretendard','Noto Sans KR','MB',sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.wrap{padding:0 22mm}
/* 표지 */
.cover{height:263mm;padding:0 24mm;display:flex;flex-direction:column;justify-content:center;position:relative;overflow:hidden;page-break-after:always}
.orbit{position:absolute;border:1px solid rgba(201,164,92,.22);border-radius:50%}
.logo{font-family:'MB','Noto Serif KR',serif;font-weight:700;letter-spacing:.35em;color:#c9a45c;font-size:12pt;margin-bottom:34mm}
.cover .kind{font-size:9.5pt;letter-spacing:.3em;color:#a59d8c;margin-bottom:4mm}
.cover h1{font-family:'MB','Noto Serif KR',serif;font-weight:700;font-size:30pt;line-height:1.3;color:#e9d9b0;margin:0 0 12mm;word-break:keep-all}
.cover .who{font-family:'MB','Noto Serif KR',serif;font-size:17pt;color:#ece4d2;margin-bottom:3mm}
.cover .birth{font-size:10.5pt;color:#a59d8c;line-height:1.8}
.cover .line{width:36mm;height:1px;background:#c9a45c;margin:12mm 0 8mm}
.cover .note{position:absolute;left:24mm;right:24mm;bottom:22mm;font-size:8.5pt;color:#7d7666;line-height:1.7}
/* 차례·데이터 */
.intro{page-break-after:always}
.sec-lbl{font-family:'MB','Noto Serif KR',serif;font-size:9.5pt;letter-spacing:.3em;color:#c9a45c;margin:0 0 5mm}
.toc{list-style:none;margin:0 0 8mm;padding:0;border-top:1px solid rgba(201,164,92,.3)}
.toc li{font-family:'MB','Noto Serif KR',serif;font-size:12pt;color:#e9d9b0;padding:2.6mm 0;border-bottom:1px solid rgba(201,164,92,.15)}
.toc .tn{display:inline-block;width:12mm;font-family:'Pretendard';font-size:9.5pt;color:#c9a45c;letter-spacing:.1em}
.chart{text-align:center;margin:2mm 0 6mm}
.chart svg{width:84mm;height:84mm}
.chart svg text{font-family:'Noto Sans Symbols','Noto Sans Symbols 2','Pretendard',sans-serif!important}
.pt{width:100%;border-collapse:collapse;font-size:9.5pt;margin-top:2mm}
.pt th{font-weight:500;color:#a59d8c;text-align:left;padding:1.5mm 2.5mm;border-bottom:1px solid rgba(201,164,92,.35);font-size:8.5pt;letter-spacing:.05em}
.pt tr{break-inside:avoid}
.pt td{padding:1.5mm 2.5mm;border-bottom:1px solid rgba(255,255,255,.06);color:#ddd5c2}
.pt td:first-child{color:#e9d9b0;font-weight:600}
.pillars{display:flex;gap:4mm;justify-content:center;margin:4mm 0 10mm}
.pl{width:28mm;border:1px solid rgba(201,164,92,.3);border-radius:3mm;padding:4mm 0;text-align:center;background:#1a1e2b}
.pl.me{border-color:#c9a45c;background:#202536}
.pk{font-size:8.5pt;color:#a59d8c;margin-bottom:2mm;letter-spacing:.1em}
.pv{font-family:'MB','Noto Serif KR',serif;font-weight:700;font-size:22pt;color:#e9d9b0;line-height:1.35}
/* 오행 색 — 먹빛 바탕에서 다섯이 다 보이는 값(피코랩 야간 팔레트와 같게) */
.pv.e-wood{color:#5fd38a}.pv.e-fire{color:#f2897a}.pv.e-earth{color:#e3bd62}.pv.e-metal{color:#cdd3dd}.pv.e-water{color:#73a9e8}
.el-key{text-align:center;font-size:8pt;letter-spacing:.18em;margin:-7mm 0 9mm;color:#7d7666}
.el-key i{font-style:normal;margin:0 2.5mm;color:#4a4740}
.el-key .e-wood{color:#5fd38a}.el-key .e-fire{color:#f2897a}.el-key .e-earth{color:#e3bd62}.el-key .e-metal{color:#cdd3dd}.el-key .e-water{color:#73a9e8}
/* 장 */
.chap{padding-top:14mm;margin-bottom:9mm;break-after:avoid;page-break-after:avoid;break-inside:avoid}
.chap.first{padding-top:4mm}
.chap .no{font-size:9pt;letter-spacing:.35em;color:#c9a45c;margin-bottom:5mm}
.chap h2{font-family:'MB','Noto Serif KR',serif;font-weight:700;font-size:23pt;color:#e9d9b0;margin:0;line-height:1.35;word-break:keep-all}
.chap .sub{font-family:'MB','Noto Serif KR',serif;font-size:12pt;color:#a59d8c;margin-top:3mm;word-break:keep-all}
.chap .rule{width:24mm;height:1px;background:#c9a45c;margin-top:8mm}
.card{margin:0 0 9mm}
.card h3+p{break-before:avoid}
h4{font-size:9.5pt;font-weight:600;letter-spacing:.12em;color:#c9a45c;margin:6mm 0 2.5mm;break-after:avoid;page-break-after:avoid}
h3{font-family:'MB','Noto Serif KR',serif;font-weight:700;color:#e9d9b0;font-size:14pt;margin:0 0 4mm;padding-left:4mm;border-left:2px solid #c9a45c;line-height:1.4;page-break-after:avoid;word-break:keep-all}
p{font-size:10.8pt;line-height:1.95;margin:0 0 4.5mm;color:#ddd5c2;word-break:keep-all;orphans:3;widows:3}
.box{margin:0 0 3.5mm;padding:4mm 5mm;border-radius:2.5mm;background:#1a1e2b;border:1px solid rgba(159,196,154,.28);page-break-inside:avoid}
.box.warn{border-color:rgba(232,130,111,.3)}
.bl{font-size:9pt;font-weight:600;letter-spacing:.06em;color:#9fc49a;margin-bottom:1.5mm}
.box.warn .bl{color:#e8826f}
.bt{font-size:10.3pt;line-height:1.85;color:#ddd5c2;word-break:keep-all}
.end{margin-top:16mm;padding:8mm 0 0;border-top:1px solid rgba(201,164,92,.3);font-size:9.5pt;color:#a59d8c;line-height:1.8;page-break-inside:avoid}
.end b{font-family:'MB','Noto Serif KR',serif;color:#e9d9b0;font-weight:700;font-size:11pt}

.key{font-family:'MB','Noto Serif KR',serif;font-size:13.5pt;line-height:1.75;color:#e9d9b0;margin:0 0 9mm;padding:0 0 7mm;border-bottom:1px solid rgba(201,164,92,.25);word-break:keep-all}
.chap{break-before:page;page-break-before:always}
h3{margin-top:8mm}
</style></head><body>
<section class="cover">
  <div class="orbit" style="width:160mm;height:160mm;right:-60mm;top:-45mm"></div>
  <div class="orbit" style="width:105mm;height:105mm;right:-32mm;top:-18mm;border-color:rgba(201,164,92,.14)"></div>
  <div class="logo">FORTUNA</div>
  <h1>종합 리포트</h1>
  <div class="who">${esc(d.name)} 님</div>
  <div class="birth">${esc(d.birth)}</div>
  <div class="line"></div>
  <div class="birth">작성일 ${esc(d.date)}</div>
  <div class="note">출생 정보로 계산한 사주와 별자리 값을 바탕으로, 스스로를 이해하는 데 도움이 되도록 인공지능(AI)이 쓴 글입니다. 앞일을 단정하지 않으며, 건강·법률·투자 판단을 대신하지 않습니다.</div>
</section>
<section class="intro wrap">
  <div class="sec-lbl">차례</div>
  <ul class="toc">${d.chapters.map((c, i) => `<li><span class="tn">${String(i + 1).padStart(2, '0')}</span>${esc(c.title)}</li>`).join('')}</ul>
  <div class="sec-lbl">사주</div>${pillarTable(d.show.pillars)}
</section>
<div class="wrap">
${d.chapters.map((c, i) => `<div class="chap"><div class="no">${String(i + 1).padStart(2, '0')}</div><h2>${esc(c.title)}</h2><div class="rule"></div></div>\n${body(c.text)}`).join('\n')}
<div class="end"><b>${esc(d.name)} 님, 끝까지 읽어 주셔서 고맙습니다.</b><br>picolab.kr 마이페이지에서 언제든 다시 볼 수 있어요.</div>
</div>
</body></html>`;
}

/** HTML → PDF (Vercel 에서는 @sparticuz/chromium, 내 PC 에서는 설치된 크롬) */
export async function htmlToPdf(html) {
  const puppeteer = (await import('puppeteer-core')).default;
  let browser;
  if (process.env.VERCEL) {
    const chromium = (await import('@sparticuz/chromium')).default;
    browser = await puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  } else {
    browser = await puppeteer.launch({ channel: 'chrome', headless: true });
  }
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 45000 });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    const bar = (inner) => `<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#12151f;width:100%;height:100%;margin:0;padding:0 22mm;display:flex;align-items:center;justify-content:space-between;font-size:7pt;color:#7d7666;font-family:sans-serif;letter-spacing:.15em">${inner}</div>`;
    return await page.pdf({
      format: 'A4', printBackground: true, displayHeaderFooter: true,
      margin: { top: '14mm', bottom: '16mm', left: '0', right: '0' },
      headerTemplate: `<style>html{-webkit-print-color-adjust:exact}#header{padding:0!important;margin:0!important}</style>${bar('')}`,
      footerTemplate: `<style>html{-webkit-print-color-adjust:exact}#footer{padding:0!important;margin:0!important}</style>${bar('<span>FORTUNA</span><span class="pageNumber"></span>')}`,
    });
  } finally { await browser.close(); }
}
