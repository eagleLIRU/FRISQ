import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useToast } from '../lib/toast';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { CATEGORIES, POSTS, countIn, filterPosts, postBySlug, type Post } from './blog/posts';
import { MenuBar, Taskbar, Win, type MenuItem } from '../components/win95/Chrome';
import { PixelIcon, type IconName } from '../components/win95/PixelIcon';
import { useTypewriter } from '../lib/useTypewriter';
import { FrisqLockup } from '../components/win95/FrisqLockup';

const HEADING = '$ Insights.for_a_healthier_web();';
const LEDE = "Technical guides, deep dives, and practical tips to help you find, fix, and improve your website's visibility in the AI era.";

function BlogTasks({ minimized, restore, article }: { minimized: boolean; restore: () => void; article: string | null }) {
  return (
    <>
      <Link to="/" className="w95-btn w95-task">
        <img src="/frisq-blue.png" alt="" width={18} height={18} className="w95-pixel" aria-hidden="true" />
        <span>FRISQ</span>
      </Link>
      <button type="button" className={`w95-btn w95-task ${article ? '' : 'is-current'}`} aria-pressed={!minimized && !article} onClick={restore}>
        <PixelIcon name="folderOpen" size={18} />
        <span>Blog</span>
      </button>
      {article && (
        <button type="button" className="w95-btn w95-task is-current" aria-pressed={!minimized} onClick={restore}>
          <PixelIcon name="doc" size={18} />
          <span>{article}</span>
        </button>
      )}
    </>
  );
}

function Hero() {
  const heading = useTypewriter(HEADING, { base: 45 });
  const lede = useTypewriter(LEDE, { enabled: heading.done, base: 14 });
  return (
    <div className="w95-hero w95-sunk">
      <div className="w95-hero-art">
        <PixelIcon name="computer" size={112} />
      </div>
      <div>
        <h1 className="w95-h1" aria-label={HEADING}>
          <span aria-hidden="true">
            <span className="w95-prompt">{heading.shown.slice(0, 1)}</span>
            {heading.shown.slice(1)}
            <span className="w95-caret" />
          </span>
        </h1>
        <p className="w95-lede">
          <span className="w95-sr">{LEDE}</span>
          <span aria-hidden="true">{lede.shown}</span>
        </p>
        <p className="w95-flow">
          {['discover', 'investigate', 'analyse', 'score', 'explain', 'fix'].map((w, i) => (
            <span key={w}>
              {i > 0 && <i aria-hidden="true">&gt; </i>}
              {w}
            </span>
          ))}
        </p>
      </div>
    </div>
  );
}

function PostCard({ post }: { post: Post }) {
  return (
    <article className="w95-card w95-win">
      <div className="w95-title is-small">
        <PixelIcon name="doc" size={16} />
        <span className="w95-title-text">{post.tag}</span>
        <span className="w95-ctl" aria-hidden="true">
          <span>_</span>
          <span>×</span>
        </span>
      </div>
      <div className="w95-card-body">
        <div className="w95-thumb w95-sunk">
          <PixelIcon name={post.icon} size={56} />
        </div>
        <div>
          <h2>{post.title}</h2>
          <p>{post.excerpt}</p>
        </div>
      </div>
      <div className="w95-card-foot">
        <Link className="w95-read" to={`/blog/${post.slug}`} aria-label={`Read article: ${post.title}`}>
          Read article
        </Link>
        <span>{post.minutes} min read</span>
      </div>
    </article>
  );
}

function Article({ post }: { post: Post | undefined }) {
  if (!post) {
    return (
      <div className="w95-empty w95-sunk">
        <h1 className="w95-h1">Article not found</h1>
        <p>That article does not exist. It may have moved.</p>
        <Link to="/blog" className="w95-btn">
          Show all posts
        </Link>
      </div>
    );
  }
  return (
    <article className="w95-article w95-sunk">
      <h1>{post.title}</h1>
      <p className="w95-meta">
        {post.category}, {post.date}, {post.minutes} min read
      </p>
      {post.body.map((line) => (line.startsWith('## ') ? <h2 key={line}>{line.slice(3)}</h2> : <p key={line}>{line}</p>))}
      <Link to={post.category ? `/blog?cat=${encodeURIComponent(post.category)}` : '/blog'} className="w95-btn" style={{ justifySelf: 'start' }}>
        Back to {post.category}
      </Link>
    </article>
  );
}

export default function BlogPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { slug } = useParams();
  const [params] = useSearchParams();
  const [query, setQuery] = useState('');
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);

  const catParam = params.get('cat');
  const category = CATEGORIES.some((c) => c.name === catParam) ? catParam : null;
  const post = postBySlug(slug);
  const reading = slug !== undefined;
  useDocumentTitle(reading ? (post?.title ?? 'Article not found') : category ? `${category} · Blog` : 'Blog');

  const posts = filterPosts(category, query);
  const pick = (c: string | null): void => {
    void navigate(c ? `/blog?cat=${encodeURIComponent(c)}` : '/blog');
  };
  const showAll = (): void => {
    setQuery('');
    pick(null);
  };
  const focusSearch = (): void => {
    setMinimized(false);
    document.getElementById('blog-search')?.focus();
  };

  const menus: Array<{ name: string; items: MenuItem[] }> = [
    { name: 'File', items: [{ label: 'Back to dashboard', to: '/' }, { label: 'Close window', run: () => void navigate('/') }] },
    { name: 'Edit', items: [{ label: 'Find posts', run: focusSearch }] },
    { name: 'View', items: [{ label: 'All posts', run: showAll }, { label: maximized ? 'Restore window' : 'Maximize window', run: () => setMaximized(!maximized) }] },
    {
      name: 'Go',
      items: [
        { label: 'Dashboard', to: '/' },
        { label: 'Local audit', to: '/local' },
        { label: 'Scan history', to: '/history' },
        { label: 'Settings', to: '/settings' },
      ],
    },
    { name: 'Favorites', items: CATEGORIES.map((c) => ({ label: c.name, run: () => pick(c.name) })) },
    { name: 'Tools', items: [{ label: 'Start a new scan', to: '/' }] },
  ];
  const tools: Array<{ to: string; label: string; icon: IconName; active?: boolean }> = [
    { to: '/blog', label: 'Home', icon: 'home' },
    { to: '/', label: 'Dashboard', icon: 'doc' },
    { to: '/local', label: 'Local audit', icon: 'folderOpen' },
    { to: '/history', label: 'Scans', icon: 'search' },
    { to: '/blog', label: 'Blog', icon: 'folderOpen', active: true },
    { to: '/settings', label: 'Settings', icon: 'gear' },
  ];
  const desktopIcons: Array<{ to: string; label: string; icon: IconName }> = [
    { to: '/', label: 'My Computer', icon: 'computer' },
    { to: '/blog', label: 'FRISQ', icon: 'folder' },
    { to: '/settings', label: 'Recycle Bin', icon: 'trash' },
    { to: '/history', label: 'Scans.txt', icon: 'doc' },
  ];
  const windowTitle = reading ? `${post?.title ?? 'Article not found'}` : 'FRISQ Blog – Insights, Guides & Technical Deep Dives';

  return (
    <div className="w95">
      <a className="w95-skip" href="#blog-content">
        Skip to articles
      </a>
      <div className="w95-desk">
        <nav className="w95-icons" aria-label="Desktop">
          {desktopIcons.map((d) => (
            <Link key={d.label} to={d.to} className="w95-icon">
              <PixelIcon name={d.icon} size={44} />
              <span>{d.label}</span>
            </Link>
          ))}
        </nav>

        {minimized ? (
          <p className="w95-lost">The Blog window is minimized. Click “Blog” in the taskbar to bring it back.</p>
        ) : (
          <Win
            title="FRISQ – Blog"
            icon="frisk"
            className={maximized ? 'is-max' : ''}
            controls={
              <span className="w95-ctl">
                <button type="button" aria-label="Minimize window" onClick={() => setMinimized(true)}>
                  _
                </button>
                <button type="button" aria-label={maximized ? 'Restore window' : 'Maximize window'} onClick={() => setMaximized(!maximized)}>
                  {maximized ? '❐' : '□'}
                </button>
                <button type="button" aria-label="Close window and return to the dashboard" onClick={() => navigate('/')}>
                  ×
                </button>
              </span>
            }
          >
            <MenuBar menus={menus} />
            <nav className="w95-toolbar" aria-label="FRISQ">
              {tools.map((t) => (
                <Link key={t.label} to={t.to} className={`w95-tool ${t.active ? 'is-active' : ''}`} aria-current={t.active ? 'page' : undefined}>
                  <PixelIcon name={t.icon} size={30} />
                  {t.label}
                </Link>
              ))}
              <div className="w95-brand">
                <FrisqLockup />
              </div>
            </nav>

            <div className="w95-body">
              <main className="w95-main" id="blog-content" tabIndex={-1}>
                <Win title={windowTitle} icon="folderOpen" controls={<span className="w95-ctl">{reading ? <Link to="/blog" aria-label="Close article and show all posts" style={{ textDecoration: 'none' }}>×</Link> : <span aria-hidden="true">×</span>}</span>}>
                  <div style={{ display: 'grid', gap: 10, padding: 6 }}>
                    {reading ? (
                      <Article post={post} />
                    ) : (
                      <>
                        <Hero />
                        <div className="w95-tabs" role="group" aria-label="Filter by category">
                          <button type="button" className="w95-btn w95-tab" aria-pressed={category === null} onClick={() => pick(null)}>
                            <PixelIcon name="doc" size={18} />
                            All Posts
                          </button>
                          {CATEGORIES.map((c) => (
                            <button key={c.name} type="button" className="w95-btn w95-tab" aria-pressed={category === c.name} onClick={() => pick(c.name)}>
                              <PixelIcon name={c.icon} size={18} />
                              {c.name}
                            </button>
                          ))}
                        </div>
                        <div aria-live="polite" className="w95-sr">
                          {posts.length} {posts.length === 1 ? 'post' : 'posts'} shown
                        </div>
                        {posts.length > 0 ? (
                          <div className="w95-grid">
                            {posts.map((p) => (
                              <PostCard key={p.slug} post={p} />
                            ))}
                          </div>
                        ) : (
                          <div className="w95-empty w95-sunk">
                            <p>No posts match “{query}”{category ? ` in ${category}` : ''}. Try another word or clear the filters.</p>
                            <button type="button" className="w95-btn" onClick={showAll}>
                              Show all posts
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </Win>
              </main>

              <aside className="w95-side" aria-label="Blog tools">
                <Win title="Search" icon="search">
                  <form
                    className="w95-pane w95-search"
                    role="search"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (reading) navigate('/blog');
                    }}
                  >
                    <label className="w95-sr" htmlFor="blog-search">
                      Search articles
                    </label>
                    <input
                      id="blog-search"
                      className="w95-field w95-sunk"
                      type="search"
                      placeholder="Search articles, topics, guides…"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        if (reading) navigate('/blog');
                      }}
                    />
                    <button type="submit" className="w95-btn">
                      Search
                    </button>
                  </form>
                </Win>

                <Win title="Categories" icon="folder">
                  <div className="w95-pane">
                    <ul className="w95-cats w95-sunk">
                      <li>
                        <button type="button" className="w95-cat" aria-pressed={category === null} onClick={() => pick(null)}>
                          <PixelIcon name="doc" size={18} />
                          <span>All posts</span>
                          <span>({countIn(null)})</span>
                        </button>
                      </li>
                      {CATEGORIES.map((c) => (
                        <li key={c.name}>
                          <button type="button" className="w95-cat" aria-pressed={category === c.name} onClick={() => pick(c.name)}>
                            <PixelIcon name={c.icon} size={18} />
                            <span>{c.name}</span>
                            <span>({countIn(c.name)})</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Win>

                <Win title="Recent Posts" icon="doc">
                  <div className="w95-pane">
                    <ul className="w95-recent w95-sunk">
                      {POSTS.slice(0, 3).map((p) => (
                        <li key={p.slug}>
                          <Link to={`/blog/${p.slug}`}>
                            <span className="w95-thumb w95-sunk">
                              <PixelIcon name={p.icon} size={32} />
                            </span>
                            <span>
                              <b>{p.title}</b>
                              <small>{p.date}</small>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Win>

                <Win title="Stay in the Loop" icon="mail">
                  <form
                    className="w95-pane w95-news"
                    onSubmit={(e) => {
                      e.preventDefault();
                      toast("Newsletter sign-up isn't available yet, so your address was not saved.", 'info');
                    }}
                  >
                    <p>Get new guides and product updates from FRISQ.</p>
                    <div className="w95-news-row">
                      <label className="w95-sr" htmlFor="blog-news">
                        Email address
                      </label>
                      <input id="blog-news" className="w95-field w95-sunk" type="email" placeholder="you@dev.com" required autoComplete="email" />
                      <button type="submit" className="w95-btn">
                        Subscribe
                      </button>
                    </div>
                  </form>
                </Win>
              </aside>
            </div>
          </Win>
        )}
      </div>
      <Taskbar>
        <BlogTasks minimized={minimized} restore={() => setMinimized(false)} article={reading ? (post?.title ?? 'Article') : null} />
      </Taskbar>
    </div>
  );
}
