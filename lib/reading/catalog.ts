/**
 * 읽을거리 피드 카탈로그. **코드에 둔다** - 피드를 더하거나 빼는 데 마이그레이션이 필요 없다.
 * DB의 `feed`는 slug로 그 피드의 가져오기 상태만 든다.
 *
 * 2026-11-28 실측에서 살아 있는 피드만 골랐다(`.omc/plans/reading-research-feeds.md`). 새 글이 몇 달째
 * 없는 곳(하이퍼커넥트, Slack, 데브시스터즈, 카카오뱅크, A List Apart 등)은 뺐다. 주소는 리디렉션을
 * 따라간 **최종 주소**다 - 가져오기는 이 주소의 호스트(와 `hosts`의 별칭) 밖으로 나가지 않는다.
 * 전부 https다.
 *
 * slug는 바꾸지 않는다. 구독(feed_sub)과 가져온 글이 slug로 찾은 feed 줄에 붙어 있다.
 * `link`는 링크 저장용 가상 피드의 자리라 카탈로그에 쓰지 않는다.
 *
 * 이 파일은 클라이언트도 읽는다(구독 설정 화면). DB 코드를 섞지 않는다.
 */

export type CategoryKey = 'backend' | 'design' | 'news' | 'ai';
export type BundleKey = 'design' | 'backend' | 'both';

export type CatalogFeed = {
  slug: string;
  name: string;
  /** 사이트 첫 화면 */
  site: string;
  /** 피드 주소. https만 */
  url: string;
  category: CategoryKey;
  /** 추천 묶음. 'both'는 둘 다에게 맞는 피드 - '둘 다' 묶음은 design + backend + both 전부다 */
  bundle: BundleKey | null;
  /** 해외 피드(글이 영어다). 구독 화면이 이름 옆에 `해외`를 붙인다. GeekNews처럼 한국어로 옮겨 주는 곳은 아니다 */
  foreign?: true;
  /**
   * 올라오는 빈도, 화면 표시용 글자('주 3건', '하루 50건'). 구독 전 피드는 한 번도 가져오지 않아 DB에
   * 빈도가 없으므로 손으로 적는다(2026-11-28 실측의 최근 30일). 없으면 화면은 사이트 호스트를 쓴다
   */
  rate?: string;
  /** 리디렉션을 따라가도 되는 다른 호스트. 서버만 쓴다 */
  hosts?: string[];
};

/** 구독 설정 화면이 이 순서로 묶는다 */
export const CATEGORIES: { key: CategoryKey; label: string }[] = [
  { key: 'backend', label: '백엔드' },
  { key: 'design', label: '디자인' },
  { key: 'news', label: 'IT 뉴스' },
  { key: 'ai', label: 'AI' },
];

export const BUNDLES: { key: BundleKey; label: string }[] = [
  { key: 'design', label: '디자인 추천' },
  { key: 'backend', label: '백엔드 추천' },
  { key: 'both', label: '둘 다' },
];

/** 링크 저장용 가상 피드의 slug. 카탈로그 slug로 쓰지 않는다 */
export const LINK_SLUG = 'link';

export const FEEDS: CatalogFeed[] = [
  // ── 백엔드 (국내) ──
  { slug: 'toss', name: '토스 테크', site: 'https://toss.tech', url: 'https://toss.tech/rss.xml', rate: '월 8건', category: 'backend', bundle: 'both' },
  { slug: 'woowahan', name: '우아한형제들', site: 'https://techblog.woowahan.com', url: 'https://techblog.woowahan.com/feed/', rate: '월 9건', category: 'backend', bundle: 'backend' },
  { slug: 'kakao', name: '카카오 tech', site: 'https://tech.kakao.com', url: 'https://tech.kakao.com/feed', rate: '월 6건', category: 'backend', bundle: 'backend' },
  { slug: 'kakaopay', name: '카카오페이 tech', site: 'https://tech.kakaopay.com', url: 'https://tech.kakaopay.com/rss', rate: '월 3건', category: 'backend', bundle: null },
  { slug: 'daangn', name: '당근 테크', site: 'https://medium.com/daangn', url: 'https://medium.com/feed/daangn', rate: '월 5건', category: 'backend', bundle: 'backend' },
  { slug: 'naver-d2', name: '네이버 D2', site: 'https://d2.naver.com', url: 'https://d2.naver.com/d2.atom', rate: '주 5건', category: 'backend', bundle: 'backend' },
  { slug: 'lycorp', name: 'LY Corp 테크블로그', site: 'https://techblog.lycorp.co.jp/ko', url: 'https://techblog.lycorp.co.jp/ko/feed/index.xml', rate: '월 3건', category: 'backend', bundle: null },
  { slug: 'banksalad', name: '뱅크샐러드', site: 'https://corp.banksalad.com/blog', url: 'https://corp.banksalad.com/blog/rss.xml', rate: '월 11건', category: 'backend', bundle: null },
  { slug: 'kurly', name: '컬리 기술 블로그', site: 'https://helloworld.kurly.com', url: 'https://helloworld.kurly.com/rss.xml', rate: '월 3건', category: 'backend', bundle: null },
  { slug: 'gccompany', name: '여기어때 기술블로그', site: 'https://techblog.gccompany.co.kr', url: 'https://techblog.gccompany.co.kr/feed', rate: '월 4건', category: 'backend', bundle: null },
  { slug: 'musinsa', name: '무신사 테크', site: 'https://medium.com/musinsa-tech', url: 'https://medium.com/feed/musinsa-tech', rate: '월 2건', category: 'backend', bundle: null },
  { slug: 'oliveyoung', name: '올리브영 테크', site: 'https://oliveyoung.tech', url: 'https://oliveyoung.tech/rss.xml', rate: '월 1건', category: 'backend', bundle: null },
  { slug: 'yogiyo', name: '요기요 기술블로그', site: 'https://techblog.yogiyo.co.kr', url: 'https://techblog.yogiyo.co.kr/feed', rate: '월 1건', category: 'backend', bundle: null },
  { slug: 'inflab', name: '인프랩 기술블로그', site: 'https://tech.inflab.com', url: 'https://tech.inflab.com/rss.xml', rate: '월 1건', category: 'backend', bundle: null },
  // ── 백엔드 (해외) ──
  { slug: 'cloudflare', name: 'Cloudflare Blog', site: 'https://blog.cloudflare.com', url: 'https://blog.cloudflare.com/rss/', rate: '주 5건', foreign: true, category: 'backend', bundle: 'backend' },
  { slug: 'aws-architecture', name: 'AWS Architecture Blog', site: 'https://aws.amazon.com/blogs/architecture', url: 'https://aws.amazon.com/blogs/architecture/feed/', rate: '하루 1건', foreign: true, category: 'backend', bundle: null },
  { slug: 'netflix', name: 'Netflix TechBlog', site: 'https://netflixtechblog.com', url: 'https://netflixtechblog.com/feed', rate: '월 2건', foreign: true, category: 'backend', bundle: null },
  { slug: 'infoq', name: 'InfoQ', site: 'https://www.infoq.com', url: 'https://feed.infoq.com/', rate: '하루 6건', foreign: true, category: 'backend', bundle: null },
  { slug: 'github-engineering', name: 'GitHub Engineering', site: 'https://github.blog/engineering', url: 'https://github.blog/engineering/feed/', rate: '월 2건', foreign: true, category: 'backend', bundle: null },
  { slug: 'stripe', name: 'Stripe Blog', site: 'https://stripe.com/blog', url: 'https://stripe.com/blog/feed.rss', rate: '월 4건', foreign: true, category: 'backend', bundle: null },
  { slug: 'martin-fowler', name: 'Martin Fowler', site: 'https://martinfowler.com', url: 'https://martinfowler.com/feed.atom', rate: '주 2건', foreign: true, category: 'backend', bundle: null },
  { slug: 'bytebytego', name: 'ByteByteGo', site: 'https://blog.bytebytego.com', url: 'https://blog.bytebytego.com/feed', rate: '하루 1건', foreign: true, category: 'backend', bundle: null },
  { slug: 'pragmatic-engineer', name: 'The Pragmatic Engineer', site: 'https://newsletter.pragmaticengineer.com', url: 'https://newsletter.pragmaticengineer.com/feed', rate: '주 3건', foreign: true, category: 'backend', bundle: null },
  { slug: 'meta-engineering', name: 'Meta Engineering', site: 'https://engineering.fb.com', url: 'https://engineering.fb.com/feed/', rate: '주 2건', foreign: true, category: 'backend', bundle: null },
  { slug: 'kubernetes', name: 'Kubernetes Blog', site: 'https://kubernetes.io/blog', url: 'https://kubernetes.io/feed.xml', rate: '월 2건', foreign: true, category: 'backend', bundle: null },
  { slug: 'the-new-stack', name: 'The New Stack', site: 'https://thenewstack.io', url: 'https://thenewstack.io/feed/', rate: '하루 5건', foreign: true, category: 'backend', bundle: null },
  { slug: 'dropbox', name: 'Dropbox Tech', site: 'https://dropbox.tech', url: 'https://dropbox.tech/feed', rate: '월 2건', foreign: true, category: 'backend', bundle: null },
  { slug: 'airbnb-engineering', name: 'Airbnb Engineering', site: 'https://medium.com/airbnb-engineering', url: 'https://medium.com/feed/airbnb-engineering', rate: '월 2건', foreign: true, category: 'backend', bundle: null },
  { slug: 'golang-weekly', name: 'Golang Weekly', site: 'https://golangweekly.com', url: 'https://cprss.s3.amazonaws.com/golangweekly.com.xml', rate: '주 1건', foreign: true, category: 'backend', bundle: null },

  // ── 디자인 (국내) ──
  { slug: 'pxd', name: 'pxd story', site: 'https://story.pxd.co.kr', url: 'https://story.pxd.co.kr/rss', rate: '월 2건', category: 'design', bundle: 'design' },
  { slug: 'yozm', name: '요즘IT', site: 'https://yozm.wishket.com/magazine', url: 'https://yozm.wishket.com/magazine/feed/', rate: '하루 1건', category: 'design', bundle: 'both' },
  { slug: 'designpress', name: '디자인프레스', site: 'https://blog.naver.com/designpress2016', url: 'https://rss.blog.naver.com/designpress2016.xml', rate: '하루 1건', category: 'design', bundle: null },
  { slug: 'opensurvey', name: '오픈서베이 블로그', site: 'https://blog.opensurvey.co.kr', url: 'https://blog.opensurvey.co.kr/feed/', rate: '주 2건', category: 'design', bundle: null },
  { slug: 'ditoday', name: '디지털 인사이트', site: 'https://ditoday.com', url: 'https://ditoday.com/feed/', rate: '하루 5건', category: 'design', bundle: null },
  // ── 디자인 (해외) ──
  { slug: 'nngroup', name: 'Nielsen Norman Group', site: 'https://www.nngroup.com', url: 'https://www.nngroup.com/feed/rss/', rate: '주 3건', foreign: true, category: 'design', bundle: 'design' },
  { slug: 'smashing', name: 'Smashing Magazine', site: 'https://www.smashingmagazine.com', url: 'https://www.smashingmagazine.com/feed/', rate: '주 2건', foreign: true, category: 'design', bundle: null },
  { slug: 'ux-collective', name: 'UX Collective', site: 'https://uxdesign.cc', url: 'https://uxdesign.cc/feed', rate: '하루 3건', foreign: true, category: 'design', bundle: 'design' },
  { slug: 'figma', name: 'Figma Blog', site: 'https://www.figma.com/blog', url: 'https://www.figma.com/blog/feed/atom.xml', rate: '주 3건', foreign: true, category: 'design', bundle: 'design' },
  { slug: 'apple-developer', name: 'Apple Developer News', site: 'https://developer.apple.com/news', url: 'https://developer.apple.com/news/rss/news.rss', rate: '주 2건', foreign: true, category: 'design', bundle: null },
  { slug: 'css-tricks', name: 'CSS-Tricks', site: 'https://css-tricks.com', url: 'https://css-tricks.com/feed/', rate: '주 4건', foreign: true, category: 'design', bundle: null },
  { slug: 'ux-planet', name: 'UX Planet', site: 'https://uxplanet.org', url: 'https://uxplanet.org/feed', rate: '하루 1건', foreign: true, category: 'design', bundle: null },
  { slug: 'sidebar', name: 'Sidebar', site: 'https://sidebar.io', url: 'https://sidebar.io/feed.xml', rate: '하루 5건', foreign: true, category: 'design', bundle: 'design' },
  { slug: 'lenny', name: "Lenny's Newsletter", site: 'https://www.lennysnewsletter.com', url: 'https://www.lennysnewsletter.com/feed', rate: '주 5건', foreign: true, category: 'design', bundle: null },
  { slug: 'brad-frost', name: 'Brad Frost', site: 'https://bradfrost.com', url: 'https://bradfrost.com/feed/feed.xml', rate: '주 2건', foreign: true, category: 'design', bundle: null },
  { slug: 'linear', name: 'Linear Blog', site: 'https://linear.app', url: 'https://linear.app/rss/now.xml', rate: '월 2건', foreign: true, category: 'design', bundle: null },
  { slug: 'codrops', name: 'Codrops', site: 'https://tympanus.net/codrops', url: 'https://tympanus.net/codrops/feed/', rate: '주 3건', foreign: true, category: 'design', bundle: null },
  { slug: 'fast-company-design', name: 'Fast Company Design', site: 'https://www.fastcompany.com/co-design', url: 'https://www.fastcompany.com/co-design/rss', rate: '하루 7건', foreign: true, category: 'design', bundle: null },
  { slug: 'dribbble', name: 'Dribbble Stories', site: 'https://dribbble.com/stories', url: 'https://dribbble.com/stories.rss', rate: '주 3건', foreign: true, category: 'design', bundle: null },
  { slug: 'product-hunt', name: 'Product Hunt', site: 'https://www.producthunt.com', url: 'https://www.producthunt.com/feed', rate: '하루 2건', foreign: true, category: 'design', bundle: null },

  // ── IT 뉴스 ──
  { slug: 'geeknews', name: 'GeekNews', site: 'https://news.hada.io', url: 'https://feeds.feedburner.com/geeknews-feed', rate: '하루 20건', category: 'news', bundle: 'both' },
  { slug: 'hn-100', name: 'Hacker News 100점+', site: 'https://news.ycombinator.com', url: 'https://hnrss.org/frontpage?points=100', rate: '하루 5건', foreign: true, category: 'news', bundle: null },
  { slug: 'the-verge', name: 'The Verge', site: 'https://www.theverge.com', url: 'https://www.theverge.com/rss/index.xml', rate: '하루 10건', foreign: true, category: 'news', bundle: null },
  { slug: 'techcrunch', name: 'TechCrunch', site: 'https://techcrunch.com', url: 'https://techcrunch.com/feed/', rate: '하루 20건', foreign: true, category: 'news', bundle: null },
  { slug: 'ars-technica', name: 'Ars Technica', site: 'https://arstechnica.com', url: 'https://feeds.arstechnica.com/arstechnica/index', rate: '하루 7건', foreign: true, category: 'news', bundle: null },
  { slug: 'lobsters', name: 'Lobsters', site: 'https://lobste.rs', url: 'https://lobste.rs/rss', rate: '하루 8건', foreign: true, category: 'news', bundle: null },
  { slug: 'zdnet-korea', name: 'ZDNet Korea', site: 'https://zdnet.co.kr', url: 'https://feeds.feedburner.com/zdkorea', rate: '하루 30건', category: 'news', bundle: null },
  { slug: 'bloter', name: '블로터', site: 'https://www.bloter.net', url: 'https://www.bloter.net/rss/allArticle.xml', rate: '하루 50건', category: 'news', bundle: null },
  { slug: 'byline', name: '바이라인네트워크', site: 'https://byline.network', url: 'https://byline.network/feed/', rate: '하루 10건', category: 'news', bundle: null },
  { slug: 'etnews-sw', name: '전자신문 SW', site: 'https://www.etnews.com', url: 'https://rss.etnews.com/Section901.xml', rate: '하루 16건', category: 'news', bundle: null },

  // ── AI ──
  { slug: 'simon-willison', name: 'Simon Willison', site: 'https://simonwillison.net', url: 'https://simonwillison.net/atom/everything/', rate: '하루 3건', foreign: true, category: 'ai', bundle: null },
  { slug: 'openai', name: 'OpenAI News', site: 'https://openai.com/news', url: 'https://openai.com/news/rss.xml', rate: '하루 3건', foreign: true, category: 'ai', bundle: null },
  { slug: 'hugging-face', name: 'Hugging Face Blog', site: 'https://huggingface.co/blog', url: 'https://huggingface.co/blog/feed.xml', rate: '하루 1건', foreign: true, category: 'ai', bundle: null },
  { slug: 'google-ai', name: 'Google AI', site: 'https://blog.google/technology/ai', url: 'https://blog.google/innovation-and-ai/technology/ai/rss/', rate: '주 4건', foreign: true, category: 'ai', bundle: null },
  { slug: 'latent-space', name: 'Latent Space', site: 'https://www.latent.space', url: 'https://latent.space/feed', rate: '하루 1건', foreign: true, category: 'ai', bundle: null, hosts: ['www.latent.space'] },
  { slug: 'aitimes', name: 'AI타임스', site: 'https://www.aitimes.com', url: 'https://www.aitimes.com/rss/allArticle.xml', rate: '하루 50건', category: 'ai', bundle: null },
];

const BY_SLUG = new Map(FEEDS.map((f) => [f.slug, f]));

export function feedBySlug(slug: string): CatalogFeed | undefined {
  return BY_SLUG.get(slug);
}

/** 묶음의 slug들(카탈로그 순서). '둘 다'는 design·backend·both 전부 */
export function bundleSlugs(key: BundleKey): string[] {
  return FEEDS.filter((f) =>
    key === 'both' ? f.bundle !== null : f.bundle === key || f.bundle === 'both',
  ).map((f) => f.slug);
}

/** 피드가 요청을 보내도 되는 호스트. 피드 주소의 호스트 + 별칭 */
export function allowedHostsOf(feed: CatalogFeed): string[] {
  return [new URL(feed.url).hostname, ...(feed.hosts ?? [])];
}
