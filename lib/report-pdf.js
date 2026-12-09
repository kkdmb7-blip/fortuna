/**
 * 리포트 PDF — A안 '밤하늘 먹빛' 디자인 (2026-12-09, 구글 문서 양식 대신)
 * 본문은 Claude 글 그대로. 지시문이 마크다운 기호를 금지하므로 빈 줄로 문단만 나눈다.
 * 한글 글꼴은 서버(크롬)에 없어서 웹 글꼴(마루부리·Pretendard)을 불러온다 — 다 불러온 뒤에 PDF 로 찍는다.
 */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TITLES = { light: '네이탈 성향 리포트', premium: '프리미엄 점성 리포트', saju: '사주 리포트', saju_premium: '프리미엄 점성 + 사주 리포트' };

function paras(text) {
  return String(text || '').replace(/\r/g, '').split(/\n{2,}/).map(p => p.trim()).filter(Boolean).map(p => {
    // 한 줄짜리 짧은 줄은 소제목처럼
    if (!p.includes('\n') && p.length <= 34 && !/[.。!?]$/.test(p)) return `<h3>${esc(p)}</h3>`;
    return `<p>${esc(p).replace(/\n/g, '<br>')}</p>`;
  }).join('\n');
}

export function reportHtml({ product, payload, parts, svg }) {
  const p = payload;
  const birth = `${p.year}년 ${p.month}월 ${p.day}일 ${p.hour}시 ${p.min}분 · ${esc(p.birth_place_text || p.place || '')}`;
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<style>
@font-face{font-family:'MB';font-weight:400;src:url(https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/MaruBuri-Regular.woff2) format('woff2');}
@font-face{font-family:'MB';font-weight:700;src:url(https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/MaruBuri-Bold.woff2) format('woff2');}
@import url('https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.css');
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;background:#12151f;color:#ece4d2;font-family:'Pretendard','MB',sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{padding:22mm 20mm;min-height:297mm;position:relative}
.cover{display:flex;flex-direction:column;justify-content:center;min-height:297mm;padding:0 24mm;position:relative;overflow:hidden;page-break-after:always}
.orbit{position:absolute;border:1px solid rgba(201,164,92,.22);border-radius:50%}
.logo{font-family:'MB';font-weight:700;letter-spacing:.3em;color:#c9a45c;font-size:13pt;margin-bottom:30mm}
.cover h1{font-family:'MB';font-weight:700;font-size:30pt;line-height:1.3;color:#e9d9b0;margin:0 0 6mm}
.cover .who{font-size:13pt;color:#ece4d2;margin-bottom:2mm}
.cover .birth{font-size:10.5pt;color:#a59d8c}
.cover .line{width:40mm;height:1px;background:#c9a45c;margin:10mm 0}
.cover .note{font-size:9pt;color:#7d7666;margin-top:40mm}
.chart{text-align:center;margin:0 0 10mm;page-break-inside:avoid}
.chart svg{width:120mm;height:120mm}
.part{page-break-before:always}
.part:first-of-type{page-break-before:auto}
.part .lbl{font-family:'MB';font-size:10pt;letter-spacing:.25em;color:#c9a45c;border-bottom:1px solid rgba(201,164,92,.35);padding-bottom:3mm;margin-bottom:8mm}
h3{font-family:'MB';font-weight:700;color:#e9d9b0;font-size:13.5pt;margin:9mm 0 3mm;page-break-after:avoid}
p{font-size:10.6pt;line-height:1.95;margin:0 0 4.5mm;color:#ddd5c2;text-align:justify;word-break:keep-all}
.end{margin-top:14mm;padding-top:5mm;border-top:1px solid rgba(201,164,92,.3);font-size:9pt;color:#7d7666;line-height:1.7}
</style></head><body>
<section class="cover">
  <div class="orbit" style="width:150mm;height:150mm;right:-55mm;top:-40mm"></div>
  <div class="orbit" style="width:100mm;height:100mm;right:-30mm;top:-15mm;border-color:rgba(201,164,92,.14)"></div>
  <div class="logo">FORTUNA</div>
  <h1>${esc(TITLES[product] || 'FORTUNA 리포트')}</h1>
  <div class="who">${esc(p.client_name)} 님</div>
  <div class="birth">${birth}</div>
  <div class="line"></div>
  <div class="birth">작성일 ${esc(p.now || '')}</div>
  <div class="note">본 리포트는 출생 정보로 계산한 점성·사주 데이터를 바탕으로, 자기 이해를 돕기 위해 작성되었습니다.<br>미래를 단정하지 않으며 참고용으로 읽어 주세요. · picolab.kr</div>
</section>
<section class="page">
${svg ? `<div class="chart">${svg}</div>` : ''}
${parts.map(pt => `<div class="part"><div class="lbl">${esc(pt.label)}</div>${paras(pt.text)}</div>`).join('\n')}
<div class="end">${esc(p.client_name)} 님, 끝까지 읽어 주셔서 고맙습니다.<br>더 묻고 싶은 것이 있으면 피코랩(picolab.kr)에서 상담사와 1:1로 이야기할 수 있어요.</div>
</section>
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
    return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally { await browser.close(); }
}
