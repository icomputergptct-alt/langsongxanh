import React, { useState, useEffect, useRef } from 'react';
import { 
  TrendingUp, 
  Layers, 
  Search, 
  BookOpen,
  ShieldCheck,
  SlidersHorizontal,
  Compass,
  FileCheck2,
  Clock,
  ArrowRight,
  WifiOff,
  Zap,
  GraduationCap,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { Header } from './components/Header';
import { DragonFireflies } from './components/DragonFireflies';
import { ArticleCard } from './components/ArticleCard';
import TechNewsSlider from './components/TechNewsSlider';
import { FEATURED_SOFTWARE, renderFeaturedSoftwareCard, type SoftwareItem } from './components/DownloadableSoftware';
import { ArticleDetail } from './components/ArticleDetail';
import { ExamLibrary, ExamDocumentViewerModal } from './components/ExamLibrary';
import { QuizRoom } from './components/QuizRoom';
import { QuizCreatorModal } from './components/QuizCreatorModal';
import { AdminDashboard } from './components/AdminDashboard';
import { SoftwareUtilities } from './components/SoftwareUtilities';
import { AuthModal } from './components/AuthModal';
import { TeacherProfileModal } from './components/TeacherProfileModal';
import { VisitorStats } from './components/VisitorStats';
import { DocumentUploadModal } from './components/DocumentUploadModal';
import { SearchResults } from './components/SearchResults';
import { ContactPage } from './components/ContactPage';
import { InformaticsVideos } from './components/InformaticsVideos';
import { MeetingRoom, parseRoomInput, POST_LOGIN_PATH_KEY } from './components/MeetingRoom';
import { Article, ExamDocument, QuizExam, SoftwareUtility, TECH_NEWS_CATEGORY, LOCAL_NEWS_CATEGORY, VIDEO_NEWS_CATEGORY, isCompactNewsCategory } from './types';
import { storageService } from './services/storageService';
import { useAuth } from './contexts/AuthContext';
import { formatRelativeTime } from './utils/relativeTime';
import { getPageNumbers } from './utils/pagination';
import { SOFTWARE_UTILITIES } from './data/initialData';
import { setPageMeta, resetPageMeta, DEFAULT_PAGE_TITLE } from './utils/seoMeta';

// The quadratic/cubic equation solver (EQN mode) lives inside the Scientific
// Calculator tool, but "giải phương trình bậc 2/3" is searched for on its own —
// give it its own indexable slugs that open the calculator straight into that mode.
const EQN_SUBPAGE_DEGREES: Record<string, 2 | 3> = {
  'giai-phuong-trinh-bac-2': 2,
  'giai-phuong-trinh-bac-3': 3,
};

const EQN_SUBPAGE_META: Record<2 | 3, { title: string; description: string }> = {
  2: {
    title: 'Giải Phương Trình Bậc 2 Online (ax² + bx + c = 0) - Long Hoà Số',
    description: 'Công cụ giải phương trình bậc 2 trực tuyến miễn phí: nhập hệ số a, b, c để nhận ngay nghiệm x1, x2 (kể cả nghiệm phức) cùng giá trị delta (Δ), thao tác giống hệt máy tính Casio fx-570ES/991ES.'
  },
  3: {
    title: 'Giải Phương Trình Bậc 3 Online (ax³ + bx² + cx + d = 0) - Long Hoà Số',
    description: 'Công cụ giải phương trình bậc 3 trực tuyến miễn phí theo công thức Cardano: nhập hệ số a, b, c, d để nhận ngay đầy đủ 3 nghiệm (thực hoặc phức), không cần cài đặt.'
  }
};

// Utilities tab lives under /software-utilities; tools are /software-utilities/{slug}.
// /cong-cu/{slug} is the old prefix — still matched so existing links and search
// results keep working, then rewritten to the new path.
const UTILITIES_BASE = '/software-utilities';
const LEGACY_UTILITIES_PREFIX = '/cong-cu/';
const isUtilitiesLandingPath = (pathname: string) => /^\/software-utilities\/?$/.test(pathname);
const isUtilitiesPath = (pathname: string) =>
  isUtilitiesLandingPath(pathname) ||
  pathname.startsWith(`${UTILITIES_BASE}/`) ||
  pathname.startsWith(LEGACY_UTILITIES_PREFIX);

// Deep-link helper: match a /software-utilities/{slug} (or legacy /cong-cu/{slug})
// pathname to its utility tool (and, for the two EQN sub-pages, which equation
// degree to auto-open).
const matchRouteFromPath = (
  pathname: string
): { tool: SoftwareUtility; eqnDegree: 2 | 3 | null } | null => {
  const match = pathname.match(/^\/(?:software-utilities|cong-cu)\/([^/]+)\/?$/);
  if (!match) return null;
  const slug = decodeURIComponent(match[1]);

  const eqnDegree = EQN_SUBPAGE_DEGREES[slug];
  if (eqnDegree) {
    const calculator = SOFTWARE_UTILITIES.find((u) => u.id === 'util-sci-calculator');
    return calculator ? { tool: calculator, eqnDegree } : null;
  }

  const tool = SOFTWARE_UTILITIES.find((u) => u.slug === slug);
  return tool ? { tool, eqnDegree: null } : null;
};

// Header menus that are a single page get their own address too.
type SimpleTab = 'informatics' | 'quiz' | 'offline' | 'admin' | 'contact';
const TAB_PATHS: Record<SimpleTab, string> = {
  informatics: '/tin-hoc',
  quiz: '/phong-thi-trac-nghiem',
  offline: '/kho-de-thi',
  admin: '/quan-tri',
  contact: '/lien-he',
};
const matchTabPath = (pathname: string): SimpleTab | null => {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return (Object.keys(TAB_PATHS) as SimpleTab[]).find((tab) => TAB_PATHS[tab] === clean) ?? null;
};
const tabPath = (tab: string): string => TAB_PATHS[tab as SimpleTab] ?? '/';

// Deep-link helper: /de-thi/{id} → the exam_documents row id ("Kho Đề Thi" library).
const matchExamDocId = (pathname: string): string | null => {
  const match = pathname.match(/^\/de-thi\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
};

// Deep-link helper: /phong-hop → meeting lobby (room null), /phong-hop/{room} → that room.
const matchMeetingPath = (pathname: string): { room: string | null } | null => {
  const match = pathname.match(/^\/phong-hop(?:\/([^/]+))?\/?$/);
  if (!match) return null;
  return { room: match[1] ? parseRoomInput(decodeURIComponent(match[1])) : null };
};

// Google sign-in returns to the site root; put a visitor who signed in from a
// meeting page (e.g. an invite link) back on it before the first render reads the URL.
// The hash/query carrying the OAuth result is kept for Supabase to pick up.
(() => {
  try {
    const path = sessionStorage.getItem(POST_LOGIN_PATH_KEY);
    if (!path) return;
    sessionStorage.removeItem(POST_LOGIN_PATH_KEY);
    if (window.location.pathname === '/' && matchMeetingPath(path)) {
      window.history.replaceState(null, '', path + window.location.search + window.location.hash);
    }
  } catch {
    // storage unavailable — the visitor just stays on the home page
  }
})();

// Meta tags for one exam document page — reuses whatever metadata the
// uploader filled in, so the title/description actually contain the subject,
// grade and exam name people search for (e.g. "đề trắc nghiệm 15 phút Toán").
const buildExamDocMeta = (doc: ExamDocument): { title: string; description: string } => {
  const titleParts = [doc.title];
  if (doc.grade) titleParts.push(`Lớp ${doc.grade}`);
  if (doc.category) titleParts.push(doc.category);
  const description =
    doc.description ||
    `Xem trước và tải xuống miễn phí đề thi "${doc.title}"${doc.category ? ` môn ${doc.category}` : ''}${
      doc.grade ? ` lớp ${doc.grade}` : ''
    } tại Kho Đề Thi Long Hoà Số.`;
  return { title: `${titleParts.join(' - ')} - Long Hoà Số`, description };
};

// Articles per page in the news feed grid.
const ARTICLES_PER_PAGE = 9;

// Once a news strip holds more than this many items, its "Xem tất cả" opens a
// dedicated page listing every item instead of expanding in place on the home page.
const NEWS_STRIP_PAGE_THRESHOLD = 12;

// Full-list pages for the compact news strips.
type NewsListKind = 'local' | 'video';
const NEWS_LIST_PAGES: Record<NewsListKind, { path: string; title: string; description: string }> = {
  local: {
    path: '/tin-tuc-dia-phuong',
    title: 'Tin tức địa phương',
    description: 'Tất cả tin tức địa phương mới nhất trên Long Hoà Số.',
  },
  video: {
    path: '/tin-tuc-video',
    title: 'Tin tức video',
    description: 'Tất cả tin tức video mới nhất trên Long Hoà Số.',
  },
};
const matchNewsListPath = (pathname: string): NewsListKind | null => {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return (Object.keys(NEWS_LIST_PAGES) as NewsListKind[]).find((k) => NEWS_LIST_PAGES[k].path === clean) ?? null;
};

export default function App() {
  const { user, profile, isAdmin, signOut, isLoading: isAuthLoading } = useAuth();
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'news' | 'informatics' | 'offline' | 'quiz' | 'admin' | 'utilities' | 'meeting' | 'contact'>(() => {
    if (matchRouteFromPath(window.location.pathname)) return 'utilities';
    if (isUtilitiesLandingPath(window.location.pathname)) return 'utilities';
    if (matchExamDocId(window.location.pathname)) return 'offline';
    if (matchMeetingPath(window.location.pathname)) return 'meeting';
    return matchTabPath(window.location.pathname) ?? 'news';
  });
  const [meetingRoom, setMeetingRoom] = useState<string | null>(
    () => matchMeetingPath(window.location.pathname)?.room ?? null
  );
  // Which tool (and, for the EQN sub-pages, which equation degree) /software-utilities/{slug}
  // should deep-link to. Both feed into SoftwareUtilities' `key` too, so browser
  // back/forward (which can't call its internal setters directly) forces a
  // remount onto the right tool/mode instead of no-op-ing.
  const [initialToolId, setInitialToolId] = useState<string | undefined>(
    () => matchRouteFromPath(window.location.pathname)?.tool.id
  );
  const [initialEqnDegree, setInitialEqnDegree] = useState<2 | 3 | null>(
    () => matchRouteFromPath(window.location.pathname)?.eqnDegree ?? null
  );
  const [articles, setArticles] = useState<Article[]>([]);
  const [isLoadingArticles, setIsLoadingArticles] = useState(true);
  const [articlesLoadError, setArticlesLoadError] = useState(false);
  const [articlesReloadKey, setArticlesReloadKey] = useState(0);
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [currentArticlePage, setCurrentArticlePage] = useState(1);
  // Full-list page for a news strip (/tin-tuc-dia-phuong, /tin-tuc-video), shown inside the news tab.
  const [newsListView, setNewsListView] = useState<NewsListKind | null>(
    () => matchNewsListPath(window.location.pathname)
  );

  const openNewsList = (kind: NewsListKind) => {
    const page = NEWS_LIST_PAGES[kind];
    setNewsListView(kind);
    if (window.location.pathname !== page.path) window.history.pushState({}, '', page.path);
    setPageMeta(`${page.title} - Long Hoà Số`, page.description, page.path);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeNewsList = () => {
    setNewsListView(null);
    if (matchNewsListPath(window.location.pathname)) window.history.pushState({}, '', '/');
    resetPageMeta();
  };

  // A deep link straight to a full-list page gets its meta too.
  useEffect(() => {
    const kind = matchNewsListPath(window.location.pathname);
    if (kind) {
      const page = NEWS_LIST_PAGES[kind];
      setPageMeta(`${page.title} - Long Hoà Số`, page.description, page.path);
    }
  }, []);

  // "Quản Trị & Tiến Độ" requires login; bounce back if the session ends while it's open.
  useEffect(() => {
    if (!isAuthLoading && !user && activeTab === 'admin') {
      setActiveTab('news');
    }
  }, [user, isAuthLoading, activeTab]);

  // Supabase clears the OAuth token from the URL fragment via `location.hash = ''`,
  // which leaves a trailing bare "#" in the address bar. Strip it once it appears.
  useEffect(() => {
    const stripTrailingHash = () => {
      if (window.location.href.endsWith('#')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    };
    stripTrailingHash();
    window.addEventListener('hashchange', stripTrailingHash);
    return () => window.removeEventListener('hashchange', stripTrailingHash);
  }, []);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllTechNews, setShowAllTechNews] = useState(false);
  const [showAllLocalNews, setShowAllLocalNews] = useState(false);
  const [showAllVideoNews, setShowAllVideoNews] = useState(false);

  // Offline management
  const [isOffline, setIsOffline] = useState(() => storageService.isOfflineMode());
  const [savedCount, setSavedCount] = useState(() => storageService.getOfflineArticles().length);

  // Modal
  const [isCreateQuizModalOpen, setIsCreateQuizModalOpen] = useState(false);
  const [quizCreatorInitialMode, setQuizCreatorInitialMode] = useState<'upload' | 'manual'>('upload');
  const [editingExam, setEditingExam] = useState<QuizExam | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  // Whether the quiz creator was opened from the teacher profile's exam list, so
  // closing it (cancel, or a non-publishing save) can return there instead of just
  // vanishing back to whatever page was underneath. A ref rather than state since
  // the onClose closure below reads it at call time either way, and this avoids any
  // risk of it reading a stale value from a state update that hasn't re-rendered yet.
  const quizModalOpenedFromProfileRef = useRef(false);

  const openCreateQuizModal = (mode?: 'upload' | 'manual') => {
    quizModalOpenedFromProfileRef.current = false;
    setEditingExam(null);
    setQuizCreatorInitialMode(mode === 'manual' ? 'manual' : 'upload');
    setIsCreateQuizModalOpen(true);
  };

  // Continuing a draft from the teacher's profile — closes the profile modal
  // and reopens the creator pre-filled with that exam's saved content.
  const openEditExamModal = (exam: QuizExam) => {
    quizModalOpenedFromProfileRef.current = true;
    setIsProfileModalOpen(false);
    setEditingExam(exam);
    setQuizCreatorInitialMode('manual');
    setIsCreateQuizModalOpen(true);
  };

  // Document upload modal ("Tải Lên Tài Liệu" quick action in the Header)
  const [isUploadDocModalOpen, setIsUploadDocModalOpen] = useState(false);
  const [docsRefreshKey, setDocsRefreshKey] = useState(0);

  // Document opened directly from the global search results
  const [searchViewingDoc, setSearchViewingDoc] = useState<ExamDocument | null>(null);

  // Exam opened directly from the global search results
  const [pendingExamId, setPendingExamId] = useState<string | null>(null);

  // Sync the selected article to the URL (/bai-viet/{slug}) so links are shareable & bookmarkable
  const selectArticle = (article: Article | null) => {
    setSelectedArticle(article);
    if (article) {
      const path = `/bai-viet/${article.slug}`;
      if (window.location.pathname !== path) window.history.pushState({}, '', path);
    } else if (window.location.pathname.startsWith('/bai-viet/')) {
      // Back to the list (or the full-list page it was opened from); other
      // pages' URLs are left to the tab sync below.
      window.history.pushState({}, '', newsListView ? NEWS_LIST_PAGES[newsListView].path : '/');
    }
  };

  // The full-list page only lives inside the news tab.
  useEffect(() => {
    if (activeTab !== 'news' && newsListView) {
      setNewsListView(null);
      // Utilities sets its own per-tool meta (from a child effect that has already run).
      if (activeTab !== 'utilities') resetPageMeta();
    }
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync the exam document being viewed to the URL (/de-thi/{id}) + document
  // meta, so each file in "Kho Đề Thi" is a distinct, shareable, indexable page
  // (with real question text once the .docx preview loads) instead of only
  // ever appearing inside a modal at "/".
  const selectExamDoc = (doc: ExamDocument | null) => {
    setSearchViewingDoc(doc);
    const path = doc ? `/de-thi/${doc.id}` : tabPath(activeTab);
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    if (doc) {
      const meta = buildExamDocMeta(doc);
      setPageMeta(meta.title, meta.description, path);
    } else {
      resetPageMeta();
    }
  };

  // Deep-link support: opening /de-thi/{id} directly should fetch and open that
  // one document, without waiting on the full library list to load.
  useEffect(() => {
    const id = matchExamDocId(window.location.pathname);
    if (!id) return;
    let cancelled = false;
    storageService
      .getExamDocumentById(id)
      .then((doc) => {
        if (cancelled || !doc) return;
        setSearchViewingDoc(doc);
        const meta = buildExamDocMeta(doc);
        setPageMeta(meta.title, meta.description, window.location.pathname);
      })
      .catch((err) => console.error('Không tải được tài liệu đề thi:', err));
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync the active utility tool to the URL (/software-utilities/{slug}) + document meta,
  // so each tool (Scientific Calculator, URL Scanner, ...) is a distinct,
  // shareable, indexable page instead of hidden behind a client-only tab state.
  // When the calculator's EQN mode is active, this points at its own dedicated
  // "giai-phuong-trinh-bac-2/3" slug instead, since that's searched for on its own.
  const handleToolChange = (tool: SoftwareUtility, eqnDegree: 2 | 3 | null) => {
    let path: string;
    let title: string;
    let description: string;

    const currentPath = window.location.pathname;
    // Opening the tab without picking a tool shows the default one, but the
    // address bar stays on the plain /software-utilities landing URL.
    const isLanding =
      !eqnDegree && tool.id === SOFTWARE_UTILITIES[0].id && !matchRouteFromPath(currentPath);

    if (isLanding) {
      path = UTILITIES_BASE;
      title = 'Tiện Ích Phần Mềm - Long Hoà Số';
      description =
        'Kho phần mềm tiện ích và công cụ kỹ thuật trực tuyến miễn phí: máy tính khoa học, giải phương trình, tạo mật khẩu, định dạng mã, tính subnet và nhiều hơn nữa.';
    } else if (eqnDegree) {
      const meta = EQN_SUBPAGE_META[eqnDegree];
      path = `${UTILITIES_BASE}/${eqnDegree === 2 ? 'giai-phuong-trinh-bac-2' : 'giai-phuong-trinh-bac-3'}`;
      title = meta.title;
      description = meta.description;
    } else {
      path = `${UTILITIES_BASE}/${tool.slug}`;
      title = `${tool.name} - Long Hoà Số`;
      description = tool.shortDesc;
    }

    if (currentPath !== path) {
      // Old /cong-cu/ links get rewritten in place so Back doesn't bounce to them.
      if (currentPath.startsWith(LEGACY_UTILITIES_PREFIX)) {
        window.history.replaceState({}, '', path);
      } else {
        window.history.pushState({}, '', path);
      }
    }
    setPageMeta(title, description, path);
  };

  // Leaving the Utilities tab for another tab: drop the tool URL/meta back to "/".
  useEffect(() => {
    if (activeTab !== 'utilities' && isUtilitiesPath(window.location.pathname)) {
      window.history.pushState({}, '', tabPath(activeTab));
      resetPageMeta();
    }
  }, [activeTab]);

  // Browser tab title follows the header menu that's open. Utilities sets its own
  // (per tool) in handleToolChange, and an open exam document keeps its own title.
  useEffect(() => {
    const TAB_TITLES: Partial<Record<typeof activeTab, string>> = {
      informatics: 'Tin Học',
      quiz: 'Phòng Thi Trắc Nghiệm',
      offline: 'Kho đề thi kiểm tra',
      admin: 'Quản Trị & Tiến Độ',
      meeting: 'Phòng Họp Online',
      contact: 'Liên Hệ Hệ Thống',
    };
    if (activeTab === 'utilities' || (activeTab === 'offline' && searchViewingDoc)) return;
    const label = TAB_TITLES[activeTab];
    document.title = label ? `${label} - Long Hoà Số` : DEFAULT_PAGE_TITLE;
  }, [activeTab, searchViewingDoc]);

  // Sync the open meeting room to the URL (/phong-hop/{room}) so the address bar
  // doubles as the invite link; leaving the tab drops it back to "/".
  const handleMeetingRoomChange = (room: string | null) => {
    setMeetingRoom(room);
    const path = room ? `/phong-hop/${encodeURIComponent(room)}` : '/phong-hop';
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
  };

  // Live-meeting count for the header badge, polled so it appears for everyone browsing.
  const [activeMeetingCount, setActiveMeetingCount] = useState(0);
  const refreshActiveMeetingCount = () => {
    storageService
      .countActiveMeetings()
      .then(setActiveMeetingCount)
      .catch((err) => console.error('Không đếm được cuộc họp đang diễn ra:', err));
  };
  useEffect(() => {
    refreshActiveMeetingCount();
    const timer = setInterval(refreshActiveMeetingCount, 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (activeTab === 'meeting') {
      if (!window.location.pathname.startsWith('/phong-hop')) {
        window.history.pushState({}, '', meetingRoom ? `/phong-hop/${encodeURIComponent(meetingRoom)}` : '/phong-hop');
      }
    } else if (window.location.pathname.startsWith('/phong-hop')) {
      setMeetingRoom(null);
      window.history.pushState({}, '', tabPath(activeTab));
    }
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Give the single-page menus (Tin Học, Phòng Thi, Kho đề thi, Quản Trị, Liên Hệ) their own URL,
  // and go back to "/" when switching from one of them to Bài Viết.
  useEffect(() => {
    const path = window.location.pathname;
    const target = TAB_PATHS[activeTab as SimpleTab];
    if (target) {
      const alreadyThere = matchTabPath(path) === activeTab || (activeTab === 'offline' && matchExamDocId(path));
      if (!alreadyThere) window.history.pushState({}, '', target);
    } else if (activeTab === 'news' && matchTabPath(path)) {
      window.history.pushState({}, '', '/');
    }
  }, [activeTab]);

  // Load articles from Supabase on mount
  useEffect(() => {
    let cancelled = false;
    setIsLoadingArticles(true);
    setArticlesLoadError(false);
    storageService
      .getArticles()
      .then((data) => {
        if (cancelled) return;
        setArticles(data);
        // Deep-link support: opening /bai-viet/{slug} directly should load that article
        const match = window.location.pathname.match(/^\/bai-viet\/([^/]+)\/?$/);
        if (match) {
          const found = data.find((a) => a.slug === decodeURIComponent(match[1]));
          if (found) {
            setSelectedArticle(found);
            setActiveTab('news');
          }
        }
      })
      .catch((err) => {
        console.error('Không tải được danh sách bài viết:', err);
        if (!cancelled) setArticlesLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingArticles(false);
      });
    setSavedCount(storageService.getOfflineArticles().length);
    return () => {
      cancelled = true;
    };
  }, [articlesReloadKey]);

  // Handle browser Back/Forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const match = window.location.pathname.match(/^\/bai-viet\/([^/]+)\/?$/);
      const route = matchRouteFromPath(window.location.pathname);
      const docId = matchExamDocId(window.location.pathname);
      const meeting = matchMeetingPath(window.location.pathname);
      const newsList = matchNewsListPath(window.location.pathname);
      setNewsListView(newsList);
      if (newsList) {
        const page = NEWS_LIST_PAGES[newsList];
        setSelectedArticle(null);
        setSearchViewingDoc(null);
        setPageMeta(`${page.title} - Long Hoà Số`, page.description, page.path);
        setActiveTab('news');
      } else if (meeting) {
        setSelectedArticle(null);
        setSearchViewingDoc(null);
        setMeetingRoom(meeting.room);
        setActiveTab('meeting');
      } else if (match) {
        const found = articles.find((a) => a.slug === decodeURIComponent(match[1]));
        setSelectedArticle(found || null);
        setActiveTab('news');
        setSearchViewingDoc(null);
      } else if (route) {
        setSelectedArticle(null);
        setSearchViewingDoc(null);
        setInitialToolId(route.tool.id);
        setInitialEqnDegree(route.eqnDegree);
        setActiveTab('utilities');
      } else if (isUtilitiesLandingPath(window.location.pathname)) {
        setSelectedArticle(null);
        setSearchViewingDoc(null);
        setInitialToolId(undefined);
        setInitialEqnDegree(null);
        setActiveTab('utilities');
      } else if (matchTabPath(window.location.pathname)) {
        setSelectedArticle(null);
        setSearchViewingDoc(null);
        resetPageMeta();
        setActiveTab(matchTabPath(window.location.pathname)!);
      } else if (docId) {
        setSelectedArticle(null);
        setActiveTab('offline');
        storageService
          .getExamDocumentById(docId)
          .then((doc) => {
            setSearchViewingDoc(doc);
            if (doc) {
              const meta = buildExamDocMeta(doc);
              setPageMeta(meta.title, meta.description, window.location.pathname);
            }
          })
          .catch((err) => console.error('Không tải được tài liệu đề thi:', err));
      } else {
        setSelectedArticle(null);
        setSearchViewingDoc(null);
        resetPageMeta();
        setActiveTab('news');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [articles]);

  // Listen to browser network changes
  useEffect(() => {
    const handleOnline = () => {
      if (!storageService.isOfflineMode()) {
        setIsOffline(false);
      }
    };
    const handleOffline = () => {
      setIsOffline(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Toggle Save Article for Offline Reading
  const handleToggleSaveOffline = (article: Article, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const isSaved = storageService.isArticleSavedOffline(article.id);
    if (isSaved) {
      storageService.removeArticleOffline(article.id);
    } else {
      storageService.saveArticleOffline(article);
    }
    setSavedCount(storageService.getOfflineArticles().length);
  };

  // Toggle Like Article
  const handleToggleLike = async (articleId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const { likes, isLiked } = await storageService.toggleLikeArticle(articleId);
    setArticles((prev) =>
      prev.map((a) => (a.id === articleId ? { ...a, likes, isLikedByUser: isLiked } : a))
    );
    if (selectedArticle && selectedArticle.id === articleId) {
      setSelectedArticle((prev) => (prev ? { ...prev, likes, isLikedByUser: isLiked } : prev));
    }
  };

  // Handle Exam Created — publishing takes the teacher to see the now-live room in
  // Quiz Room, not back to their profile, even if this edit was opened from there.
  const [examsRefreshKey, setExamsRefreshKey] = useState(0);
  const handleExamCreated = (newExam: QuizExam) => {
    quizModalOpenedFromProfileRef.current = false;
    setActiveTab('quiz');
    setExamsRefreshKey((k) => k + 1);
  };

  // Creating a quiz requires an account; taking one does not.
  const requireAuthThenOpenQuizModal = (mode?: 'upload' | 'manual') => {
    if (!user) {
      setIsAuthModalOpen(true);
    } else {
      setEditingExam(null);
      setQuizCreatorInitialMode(mode === 'manual' ? 'manual' : 'upload');
      setIsCreateQuizModalOpen(true);
    }
  };

  // Uploading a document requires an account, same as creating a quiz.
  const requireAuthThenOpenUploadModal = () => {
    if (!user) {
      setIsAuthModalOpen(true);
    } else {
      setIsUploadDocModalOpen(true);
    }
  };

  // Filter Articles — the home page always lists every article; only the
  // global search bar narrows it.
  const filteredArticles = articles.filter((art) => {
    const q = searchQuery.toLowerCase();
    return (
      art.title.toLowerCase().includes(q) ||
      art.summary.toLowerCase().includes(q) ||
      art.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  // Jump back to page 1 whenever a filter narrows/widens the result set —
  // otherwise the user could land on a now-empty page past the new last page.
  useEffect(() => {
    setCurrentArticlePage(1);
  }, [searchQuery]);

  // Compact tech-news cards don't line up with the big article cards, so they
  // get their own strip above the grid (newest first, page 1 only) and the
  // paginated grid holds regular articles.
  const TECH_NEWS_STRIP_LIMIT = 6;
  // Temporarily hidden on the news page; set back to true to show the tech-news strip again.
  const SHOW_TECH_NEWS_STRIP = false;
  const techNewsInList = filteredArticles
    .filter((a) => a.category === TECH_NEWS_CATEGORY)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  const localNewsInList = filteredArticles
    .filter((a) => a.category === LOCAL_NEWS_CATEGORY)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  const videoNewsInList = filteredArticles
    .filter((a) => a.category === VIDEO_NEWS_CATEGORY)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  const gridArticles = filteredArticles.filter((a) => !isCompactNewsCategory(a.category));

  // A titled strip of compact news cards: an auto-sliding row, or the full grid once "Xem tất cả" is on.
  const renderNewsStrip = (
    title: string,
    dotClass: string,
    items: Article[],
    showAll: boolean,
    toggleShowAll: () => void,
    // Show "Xem tất cả" even when everything already fits in the slider.
    alwaysShowToggle = false,
    // Full-list page to open instead of expanding in place once the strip grows past the threshold.
    listKind?: NewsListKind
  ) => {
    if (items.length === 0) return null;
    const opensListPage = !!listKind && items.length > NEWS_STRIP_PAGE_THRESHOLD;
    const handleToggle = () => (opensListPage ? openNewsList(listKind!) : toggleShowAll());
    const showAllInline = showAll && !opensListPage;
    return (
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100">
            <span className={`w-2 h-2 ${dotClass} rounded-full animate-pulse`}></span>
            {title}
          </h3>
          {(alwaysShowToggle || items.length > TECH_NEWS_STRIP_LIMIT) && (
            <button onClick={handleToggle} className="text-xs font-bold text-blue-400 hover:text-blue-300">
              {showAllInline ? 'Thu gọn ↑' : `Xem tất cả (${items.length}) →`}
            </button>
          )}
        </div>
        {showAllInline ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((article) => (
              <React.Fragment key={article.id}>{renderNewsCard(article)}</React.Fragment>
            ))}
          </div>
        ) : (
          <TechNewsSlider<Article>
            items={items.slice(0, TECH_NEWS_STRIP_LIMIT)}
            getKey={(article) => article.id}
            renderItem={renderNewsCard}
          />
        )}
      </div>
    );
  };

  const renderNewsCard = (article: Article) => (
    <ArticleCard
      article={article}
      isSavedOffline={storageService.isArticleSavedOffline(article.id)}
      onSelectArticle={(art) => selectArticle(art)}
      onToggleSaveOffline={(art, e) => handleToggleSaveOffline(art, e)}
      onToggleLike={(id, e) => handleToggleLike(id, e)}
    />
  );

  // Full-list page for one news strip: every item in that category, newest first.
  const renderNewsListPage = (kind: NewsListKind) => {
    const page = NEWS_LIST_PAGES[kind];
    const items = kind === 'local' ? localNewsInList : videoNewsInList;
    const dotClass = kind === 'local' ? 'bg-amber-400' : 'bg-rose-500';
    return (
      <div className="space-y-6 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-xl sm:text-2xl font-bold text-slate-100">
            <span className={`w-2.5 h-2.5 ${dotClass} rounded-full animate-pulse`}></span>
            {page.title}
            <span className="text-sm font-semibold text-slate-400">({items.length})</span>
          </h2>
          <button
            onClick={closeNewsList}
            className="flex items-center gap-1.5 text-xs font-bold text-blue-400 hover:text-blue-300 bg-slate-800/70 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 rounded-xl transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            Về trang chủ
          </button>
        </div>
        {items.length === 0 ? (
          <div className="text-center py-16 bg-slate-900/60 border border-slate-800 rounded-3xl p-8 text-sm text-slate-400">
            Chưa có tin nào trong mục này.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((article) => (
              <React.Fragment key={article.id}>{renderNewsCard(article)}</React.Fragment>
            ))}
          </div>
        )}
      </div>
    );
  };

  const articleTotalPages = Math.max(1, Math.ceil(gridArticles.length / ARTICLES_PER_PAGE));
  // Clamp in case the list itself shrank and the page we were on no longer exists.
  const safeArticlePage = Math.min(currentArticlePage, articleTotalPages);
  const paginatedArticles = gridArticles.slice(
    (safeArticlePage - 1) * ARTICLES_PER_PAGE,
    safeArticlePage * ARTICLES_PER_PAGE
  );

  // Page controls sit below the grid, so bring the new page's first row into view.
  const articleListTopRef = useRef<HTMLDivElement>(null);
  const goToArticlePage = (page: number) => {
    setCurrentArticlePage(Math.min(Math.max(1, page), articleTotalPages));
    articleListTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // "Tin cùng nhóm" slider under an open article: newest articles in the same category.
  const relatedArticles = selectedArticle
    ? articles
        .filter((a) => a.category === selectedArticle.category && a.id !== selectedArticle.id)
        .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
        .slice(0, 8)
    : [];

  // The big home-page hero card: the newest article ticked "Tin tức hiển thị trang chủ"
  // in the editor (stored in the is_deep_analysis flag), else the first article.
  const featuredArticle =
    articles
      .filter((a) => a.isDeepAnalysis)
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())[0] ||
    articles[0];

  // Home page "Tin tức công nghệ mới" card: the 3 newest articles in the
  // tech-news category, falling back to the 3 newest articles overall so the
  // card is never empty before any tech news has been posted.
  const byNewest = (a: Article, b: Article) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  const techNewsArticles = articles.filter((a) => a.category === TECH_NEWS_CATEGORY);
  const latestNewsItems = (techNewsArticles.length > 0 ? techNewsArticles : articles).slice().sort(byNewest).slice(0, 3);

  return (
    <div className="min-h-screen text-slate-100 flex flex-col font-sans selection:bg-blue-600 selection:text-white relative">

      {/* Background image + dark overlay so text stays readable */}
      <div
        className="fixed inset-0 -z-10 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/bg.png')" }}
      />
      <div className="fixed inset-0 -z-10 bg-slate-950/75" />
      <div className="fixed inset-0 -z-10 overflow-hidden pointer-events-none">
        <DragonFireflies fireflyCount={50} dragonCount={2} colors={['253, 224, 71', '255, 255, 255']} />
      </div>

      {/* Top Main Navigation Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={(tab) => {
          setActiveTab(tab);
          if (newsListView) {
            // Off a full-list page (or an article opened from it) back to the home feed.
            setSelectedArticle(null);
            closeNewsList();
            if (window.location.pathname.startsWith('/bai-viet/')) window.history.pushState({}, '', '/');
          } else {
            selectArticle(null); // Return to list view
          }
        }}
        isOffline={isOffline}
        savedOfflineCount={savedCount}
        activeMeetingCount={activeMeetingCount}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        openCreateQuizModal={requireAuthThenOpenQuizModal}
        openUploadDocumentModal={requireAuthThenOpenUploadModal}
        user={user}
        isAdmin={isAdmin}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        onSignOut={signOut}
        onOpenProfile={() => setIsProfileModalOpen(true)}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        
        {/* Offline Banner Warning when in offline mode */}
        {isOffline && (
          <div className="mb-6 p-4 bg-amber-500/10 border border-amber-500/30 rounded-3xl flex items-center justify-between gap-4 text-xs text-amber-300 animate-in fade-in shadow-lg shadow-amber-500/5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
                <WifiOff className="w-4 h-4" />
              </div>
              <span>
                <strong>Chế độ Ngoại Tuyến (Offline Mode) đang kích hoạt:</strong> Bạn có thể đọc đầy đủ {savedCount} bài viết trong Kho Lưu Trữ Ngoại Tuyến và làm các bài thi đã được lưu trên thiết bị.
              </span>
            </div>

            <button
              onClick={() => setActiveTab('offline')}
              className="bg-amber-500 text-slate-950 font-bold px-3.5 py-1.5 rounded-xl whitespace-nowrap hover:bg-amber-400 transition-colors shadow-sm"
            >
              Mở Kho Offline
            </button>
          </div>
        )}

        {/* Global search override — searching from any tab surfaces matching
            articles, exams, and documents together, regardless of activeTab. */}
        {searchQuery.trim() && !selectedArticle ? (
          <SearchResults
            query={searchQuery}
            articles={articles}
            onSelectArticle={(art) => {
              selectArticle(art);
              setActiveTab('news');
            }}
            onOpenExam={(ex) => {
              setPendingExamId(ex.id);
              setActiveTab('quiz');
              setSearchQuery('');
            }}
            onOpenDocument={(doc) => selectExamDoc(doc)}
          />
        ) : (
        <>
        {/* ============================================================ */}
        {/* TAB 1: NEWS & DEEP ANALYSIS ARTICLES                         */}
        {/* ============================================================ */}
        {activeTab === 'news' && (
          <>
            {isLoadingArticles ? (
              <div className="flex justify-center py-24" role="status" aria-label="Đang tải">
                <div className="w-10 h-10 rounded-full border-4 border-slate-200 border-t-blue-600 border-r-emerald-500 animate-spin" />
              </div>
            ) : selectedArticle ? (
              /* Article Deep Detail View */
              <ArticleDetail
                key={selectedArticle.id}
                article={selectedArticle}
                isSavedOffline={storageService.isArticleSavedOffline(selectedArticle.id)}
                onBack={() => selectArticle(null)}
                onToggleSaveOffline={(art) => handleToggleSaveOffline(art)}
                onToggleLike={(id) => handleToggleLike(id)}
                relatedSection={
                  relatedArticles.length > 0 && (
                    <div className="mt-10">
                      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100 mb-3">
                        <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse"></span>
                        Tin cùng nhóm: {selectedArticle.category}
                      </h3>
                      <TechNewsSlider<Article>
                        items={relatedArticles}
                        getKey={(article) => article.id}
                        renderItem={(article) => (
                          <ArticleCard
                            compact
                            article={article}
                            isSavedOffline={storageService.isArticleSavedOffline(article.id)}
                            onSelectArticle={(art) => {
                              selectArticle(art);
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            onToggleSaveOffline={(art, e) => handleToggleSaveOffline(art, e)}
                            onToggleLike={(id, e) => handleToggleLike(id, e)}
                          />
                        )}
                      />
                    </div>
                  )
                }
              />
            ) : newsListView ? (
              renderNewsListPage(newsListView)
            ) : (
              /* Article Feed & Explorer View with Signature Bento Grid */
              <div className="space-y-8 pb-16">
                
                {/* Bento Grid Showcase Section (When no active search filter) */}
                {!searchQuery && (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6">
                    
                    {/* BENTO 1: Hero Featured Deep Analysis (8 cols) */}
                    {featuredArticle && (
                      <section
                        id="bento-hero-featured"
                        onClick={() => selectArticle(featuredArticle)}
                        className="glass-panel md:col-span-12 lg:col-span-8 rounded-3xl p-6 sm:p-8 relative overflow-hidden group cursor-pointer transition-all duration-300 hover:border-blue-500/60 hover:shadow-2xl hover:shadow-blue-500/10 min-h-[380px] flex flex-col justify-end"
                      >
                        {/* Cover Image Background with dark overlay */}
                        <div className="absolute inset-0 z-0">
                          <img
                            src={featuredArticle.coverImage}
                            alt={featuredArticle.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 opacity-60 group-hover:opacity-70"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent" />
                        </div>

                        <div className="relative z-10 flex flex-col justify-end">
                          <div className="flex flex-wrap items-center gap-2 mb-3">
                            <span className="bg-blue-600 text-white text-[10px] font-bold px-2.5 py-1 rounded-lg uppercase tracking-wider shadow-sm">
                              Tin nổi bật
                            </span>
                            <span className="bg-slate-900/80 text-blue-400 border border-slate-700/80 text-[10px] font-semibold px-2 py-0.5 rounded-lg backdrop-blur-md">
                              {featuredArticle.category}
                            </span>
                          </div>

                          <h2 className="text-2xl sm:text-3xl font-bold text-slate-100 group-hover:text-blue-300 transition-colors mb-2 leading-tight">
                            {featuredArticle.title}
                          </h2>

                          <p className="text-slate-300 text-xs sm:text-sm mb-5 line-clamp-2 max-w-2xl leading-relaxed">
                            {featuredArticle.summary}
                          </p>

                          <div className="flex flex-wrap gap-3 items-center pt-2">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                selectArticle(featuredArticle);
                              }}
                              className="bg-white text-slate-950 px-5 py-2.5 rounded-xl text-sm font-bold shadow-md hover:bg-slate-200 transition-colors"
                            >
                              Đọc ngay
                            </button>
                            <button
                              onClick={(e) => handleToggleSaveOffline(featuredArticle, e)}
                              className="bg-slate-800/90 text-white px-4 py-2.5 rounded-xl text-sm font-bold border border-slate-700 hover:bg-slate-700 transition-colors flex items-center gap-1.5 backdrop-blur-sm"
                            >
                              <span>{storageService.isArticleSavedOffline(featuredArticle.id) ? 'Đã lưu trong kho' : 'Lưu ngoại tuyến'}</span>
                            </button>
                          </div>
                        </div>
                      </section>
                    )}

                    {/* BENTO 2: Live Tech News Pulse (4 cols) */}
                    <section className="glass-panel md:col-span-12 lg:col-span-4 rounded-3xl p-6 flex flex-col justify-between hover:border-slate-600/60 transition-colors">
                      <div>
                        <h3 className="text-base font-bold mb-4 flex items-center gap-2 text-slate-100">
                          <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse"></span>
                          <span>Tin tức công nghệ mới</span>
                        </h3>

                        <div className="space-y-3.5">
                          {latestNewsItems.length === 0 ? (
                            <p className="text-xs text-slate-500">Chưa có tin tức nào.</p>
                          ) : (
                            latestNewsItems.map((art, idx) => (
                              <div
                                key={art.id}
                                onClick={() => selectArticle(art)}
                                className={`${idx < latestNewsItems.length - 1 ? 'border-b border-slate-800 pb-3' : 'pb-1'} cursor-pointer group/news flex items-start gap-3`}
                              >
                                <div className="w-16 h-16 shrink-0 rounded-xl overflow-hidden bg-slate-800 border border-slate-700/60">
                                  {art.coverImage && (
                                    <img
                                      src={art.coverImage}
                                      alt={art.title}
                                      loading="lazy"
                                      className="w-full h-full object-cover group-hover/news:scale-105 transition-transform duration-500"
                                    />
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs text-blue-400 font-medium mb-1">{formatRelativeTime(art.publishedAt)}</p>
                                  <h4 className="text-xs sm:text-sm font-semibold text-slate-200 group-hover/news:text-blue-400 transition-colors line-clamp-2">
                                    {art.title}
                                  </h4>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      <div className="pt-4 border-t border-slate-800/80 text-center">
                        <button
                          onClick={() => {
                            setShowAllTechNews(true);
                            articleListTopRef.current?.scrollIntoView({ behavior: 'smooth' });
                          }}
                          className="text-slate-400 hover:text-blue-400 text-xs font-bold uppercase tracking-wider transition-colors"
                        >
                          Xem tất cả tin tức →
                        </button>
                      </div>
                    </section>

                  </div>
                )}

                {/* Scroll anchor for pagination and "Xem tất cả tin tức" */}
                <div ref={articleListTopRef} className="scroll-mt-32" />

                {/* Articles Grid */}
                {articlesLoadError ? (
                  <div className="text-center py-16 bg-slate-900/60 border border-slate-800 rounded-3xl p-8">
                    <h3 className="text-base font-bold text-slate-300 mb-1">
                      Không tải được danh sách bài viết
                    </h3>
                    <p className="text-xs text-slate-500 mb-4">
                      Kết nối tới máy chủ bị gián đoạn. Vui lòng thử lại.
                    </p>
                    <button
                      onClick={() => setArticlesReloadKey((k) => k + 1)}
                      className="text-xs bg-slate-800 hover:bg-slate-700 text-blue-400 font-bold px-4 py-2 rounded-xl"
                    >
                      Thử lại
                    </button>
                  </div>
                ) : filteredArticles.length === 0 ? (
                  <div className="text-center py-16 bg-slate-900/60 border border-slate-800 rounded-3xl p-8">
                    <Search className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                    <h3 className="text-base font-bold text-slate-300 mb-1">
                      Không tìm thấy bài viết phù hợp
                    </h3>
                    <p className="text-xs text-slate-500 mb-4">
                      Vui lòng thử từ khóa tìm kiếm khác hoặc chuyển danh mục hiển thị.
                    </p>
                    <button
                      onClick={() => {
                        setSearchQuery('');
                      }}
                      className="text-xs bg-slate-800 hover:bg-slate-700 text-blue-400 font-bold px-4 py-2 rounded-xl"
                    >
                      Đặt lại bộ lọc
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {SHOW_TECH_NEWS_STRIP && safeArticlePage === 1 &&
                      renderNewsStrip('Tin công nghệ mới', 'bg-red-500', techNewsInList, showAllTechNews, () => setShowAllTechNews((v) => !v))}
                    {safeArticlePage === 1 &&
                      renderNewsStrip('Tin tức địa phương', 'bg-amber-400', localNewsInList, showAllLocalNews, () => setShowAllLocalNews((v) => !v), false, 'local')}
                    {safeArticlePage === 1 &&
                      renderNewsStrip('Tin tức video', 'bg-rose-500', videoNewsInList, showAllVideoNews, () => setShowAllVideoNews((v) => !v), true, 'video')}

                    {paginatedArticles.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {paginatedArticles.map((article) => (
                          <ArticleCard
                            key={article.id}
                            article={article}
                            isSavedOffline={storageService.isArticleSavedOffline(article.id)}
                            onSelectArticle={(art) => selectArticle(art)}
                            onToggleSaveOffline={(art, e) => handleToggleSaveOffline(art, e)}
                            onToggleLike={(id, e) => handleToggleLike(id, e)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Pagination — only shown once there's more than one page's worth of articles */}
                {articleTotalPages > 1 && (
                  <div className="flex items-center justify-center gap-1.5 mt-8">
                    <button
                      type="button"
                      onClick={() => goToArticlePage(safeArticlePage - 1)}
                      disabled={safeArticlePage === 1}
                      className="flex items-center justify-center w-9 h-9 rounded-xl bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-white border border-slate-700 transition-colors"
                      aria-label="Trang trước"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>

                    {getPageNumbers(safeArticlePage, articleTotalPages).map((page, idx) =>
                      page === '…' ? (
                        <span key={`ellipsis-${idx}`} className="w-9 h-9 flex items-center justify-center text-slate-500 text-sm">
                          …
                        </span>
                      ) : (
                        <button
                          key={page}
                          type="button"
                          onClick={() => goToArticlePage(page)}
                          className={`w-9 h-9 rounded-xl text-sm font-bold border transition-colors ${
                            page === safeArticlePage
                              ? 'bg-blue-600 border-blue-500 text-white shadow-md shadow-blue-500/20'
                              : 'bg-slate-800/70 hover:bg-slate-700 border-slate-700 text-slate-300'
                          }`}
                        >
                          {page}
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      onClick={() => goToArticlePage(safeArticlePage + 1)}
                      disabled={safeArticlePage === articleTotalPages}
                      className="flex items-center justify-center w-9 h-9 rounded-xl bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-white border border-slate-700 transition-colors"
                      aria-label="Trang sau"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Featured downloadable software, styled like the news strips */}
                {FEATURED_SOFTWARE.length > 0 && (
                  <div className="mt-10">
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100">
                        <span className="w-2 h-2 bg-blue-400 rounded-full animate-pulse"></span>
                        Phần mềm tiện ích nổi bật
                      </h3>
                      <button
                        onClick={() => {
                          setActiveTab('utilities');
                          selectArticle(null);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="text-xs font-bold text-blue-400 hover:text-blue-300"
                      >
                        Xem tất cả phần mềm →
                      </button>
                    </div>
                    <TechNewsSlider<SoftwareItem>
                      items={FEATURED_SOFTWARE}
                      getKey={(item) => item.name}
                      renderItem={renderFeaturedSoftwareCard}
                    />
                  </div>
                )}

              </div>
            )}
          </>
        )}

        {/* ============================================================ */}
        {/* TAB 2: EXAM LIBRARY ("Kho đề thi kiểm tra")                  */}
        {/* ============================================================ */}
        {activeTab === 'offline' && (
          <ExamLibrary
            isOffline={isOffline}
            onSelectArticle={(art) => {
              selectArticle(art);
              setActiveTab('news');
            }}
            onRefreshSavedCount={() => setSavedCount(storageService.getOfflineArticles().length)}
            refreshKey={docsRefreshKey}
            globalSearchQuery={searchQuery}
            onViewDoc={selectExamDoc}
            onRequireAuth={() => setIsAuthModalOpen(true)}
          />
        )}

        {/* ============================================================ */}
        {/* TAB 3: QUIZ & EXAM ROOMS                                     */}
        {/* ============================================================ */}
        {activeTab === 'quiz' && (
          <QuizRoom
            openCreateQuizModal={requireAuthThenOpenQuizModal}
            examsRefreshKey={examsRefreshKey}
            globalSearchQuery={searchQuery}
            initialExamId={pendingExamId || undefined}
            onInitialExamConsumed={() => setPendingExamId(null)}
            onAttemptRecorded={() => {
              // Bumps QuizRoom's exams list refresh so the room's "HS đã thi"
              // count reflects the attempt just submitted (server-side
              // participantsCount/averageScore are already updated by the
              // submit_exam_attempt RPC — the client just needs to refetch).
              setExamsRefreshKey((k) => k + 1);
            }}
          />
        )}

        {/* ============================================================ */}
        {/* TAB 4: ADMIN PROGRESS DASHBOARD                              */}
        {/* ============================================================ */}
        {activeTab === 'admin' && (
          <AdminDashboard
            onOpenCreateQuiz={requireAuthThenOpenQuizModal}
            isAdmin={isAdmin}
            userId={user?.id}
            userEmail={user?.email}
            onArticlesChanged={() => setArticlesReloadKey((k) => k + 1)}
          />
        )}

        {/* ============================================================ */}
        {/* TAB 5: SOFTWARE UTILITIES & USER GUIDES                     */}
        {/* ============================================================ */}
        {activeTab === 'utilities' && (
          <SoftwareUtilities
            key={`${initialToolId || 'default'}-${initialEqnDegree ?? 'none'}`}
            initialToolId={initialToolId}
            initialEqnDegree={initialEqnDegree}
            onToolChange={handleToolChange}
          />
        )}

        {/* ============================================================ */}
        {/* TAB 7: SYSTEM CONTACT PAGE                                   */}
        {/* ============================================================ */}
        {/* ============================================================ */}
        {/* TAB 6: ONLINE MEETING ROOM (Jitsi)                           */}
        {/* ============================================================ */}
        {activeTab === 'meeting' && (
          <MeetingRoom
            room={meetingRoom}
            onRoomChange={handleMeetingRoomChange}
            onRequireAuth={() => setIsAuthModalOpen(true)}
            onMeetingsChanged={refreshActiveMeetingCount}
          />
        )}

        {activeTab === 'contact' && (
          <ContactPage />
        )}

        {activeTab === 'informatics' && <InformaticsVideos isAdmin={isAdmin} />}
        </>
        )}

      </main>

      {/* Quiz Creator Modal Dialog — unmounted while closed so it always opens with a clean slate */}
      {isCreateQuizModalOpen && (
        <QuizCreatorModal
          initialMode={quizCreatorInitialMode}
          onClose={() => {
            setIsCreateQuizModalOpen(false);
            if (quizModalOpenedFromProfileRef.current) {
              setIsProfileModalOpen(true);
            }
          }}
          onExamCreated={handleExamCreated}
          authorId={user?.id}
          authorName={profile?.fullName || user?.email}
          schoolName={profile?.schoolName}
          editingExam={editingExam}
        />
      )}

      {/* Auth Modal Dialog */}
      <AuthModal isOpen={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)} />

      {/* Teacher Profile Modal */}
      <TeacherProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => {
          setIsProfileModalOpen(false);
          setExamsRefreshKey((k) => k + 1);
        }}
        onEditExam={openEditExamModal}
      />

      {/* Document Viewer — opened directly from a global search result */}
      {searchViewingDoc && (
        <ExamDocumentViewerModal doc={searchViewingDoc} onClose={() => selectExamDoc(null)} />
      )}

      {/* Document Upload Modal — unmounted while closed so it always opens with a clean slate */}
      {isUploadDocModalOpen && (
        <DocumentUploadModal
          onClose={() => setIsUploadDocModalOpen(false)}
          onUploaded={() => {
            setDocsRefreshKey((k) => k + 1);
            setActiveTab('offline');
          }}
        />
      )}

      {/* Platform Footer */}
      <footer className="border-t border-slate-900 bg-slate-950/80 backdrop-blur text-slate-500 text-xs py-8 mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <img src="/logo-lhs-192.png" alt="Long Hoà Số" className="w-6 h-6 rounded-lg" />
            <span className="font-semibold text-slate-300">Long Hoà Số</span>
            <span className="text-slate-600">| Nền tảng kết nối Tri thức Công nghệ Số</span>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
            <VisitorStats />
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
              <span>Offline Cache Vault Ready</span>
            </span>
            <span className="flex items-center gap-1">
              <Zap className="w-3.5 h-3.5 text-indigo-400" />
              <span>Gemini AI Engine Integrated</span>
            </span>
            <span className="flex items-center gap-1">
              <GraduationCap className="w-3.5 h-3.5 text-emerald-400" />
              <span>Smart Assessment System</span>
            </span>
          </div>
        </div>
      </footer>

    </div>
  );
}
