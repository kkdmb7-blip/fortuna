/**
 * 리포트 메일 — 사장님 Gmail 로 직접 (메이크 '메일 보내기' 대신, 2026-12-09)
 * 환경변수 GMAIL_USER · GMAIL_APP_PASSWORD (구글 계정 → 보안 → 2단계 인증 → 앱 비밀번호 16자리)
 * 없으면 보내지 않고 false — 그때는 사장님께 PDF 링크만 알린다(api/report.js).
 * 메이크처럼 사장님 주소(REPORT_BCC, 기본 kkdmb@naver.com)로 숨은 사본을 보낸다.
 */
export function mailReady() { return !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD); }

const SUBJECT = {
  light: 'FORTUNA 점성 리포트 전달드립니다',
  premium: 'FORTUNA 점성 리포트 전달드립니다',
  saju: 'FORTUNA 사주리포트 전달드립니다',
  saju_premium: 'FORTUNA 프리미엄 점성+사주 리포트 전달드립니다',
};

export async function sendReport({ product, to, name, pdf }) {
  if (!mailReady()) return false;
  const nodemailer = (await import('nodemailer')).default;
  const t = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') } });
  await t.sendMail({
    from: `"FORTUNA" <${process.env.GMAIL_USER}>`,
    to, bcc: process.env.REPORT_BCC || 'kkdmb@naver.com',
    subject: `${SUBJECT[product] || 'FORTUNA 리포트 전달드립니다'} ${name}`,
    html: `<p>안녕하세요 ${String(name).replace(/[<>&]/g, '')}님,</p><p>FORTUNA 리포트 PDF를 첨부드립니다.</p><p>감사합니다.<br>picolab.kr</p>`,
    attachments: [{ filename: `FORTUNA_${name}.pdf`, content: Buffer.from(pdf), contentType: 'application/pdf' }],
  });
  return true;
}
