import { ActivityLog, Article, Comment, ContactMessage, ExamAttempt, ExamDocument, Meeting, OfflineArticle, QuizExam, ReviewedQuestion, VideoItem, DEFAULT_AVATAR, resolveAvatar } from '../types';
import { supabase } from './supabaseClient';
import { generateExamPdfBlob } from './examPdf';

// Local-only state: things that are inherently per-device (offline cache,
// the "simulate offline" dev toggle, and this browser's like/bookmark overlay
// since the app has no user accounts / auth).
const LOCAL_KEYS = {
  OFFLINE_ARTICLES: 'techpulse_offline_articles_v1',
  SIMULATED_OFFLINE: 'techpulse_simulated_offline_v1',
  LIKED_ARTICLES: 'techpulse_liked_articles_v1',
  LIKED_COMMENTS: 'techpulse_liked_comments_v1',
};

function safeGet<T>(key: string, defaultValue: T): T {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : defaultValue;
  } catch (e) {
    console.warn(`Error reading ${key} from localStorage:`, e);
    return defaultValue;
  }
}

function safeSet<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn(`Error writing ${key} to localStorage:`, e);
  }
}

function getLikedArticleIds(): Set<string> {
  return new Set(safeGet<string[]>(LOCAL_KEYS.LIKED_ARTICLES, []));
}

function setLikedArticleIds(ids: Set<string>): void {
  safeSet(LOCAL_KEYS.LIKED_ARTICLES, Array.from(ids));
}

function getLikedCommentIds(): Set<string> {
  return new Set(safeGet<string[]>(LOCAL_KEYS.LIKED_COMMENTS, []));
}

function setLikedCommentIds(ids: Set<string>): void {
  safeSet(LOCAL_KEYS.LIKED_COMMENTS, Array.from(ids));
}

// "nguyen thi an" and "nguyễn thị an" should count as the same student — strip
// Vietnamese diacritics (đ/Đ don't decompose under NFD, so handled separately)
// before comparing names.
function normalizeNameForMatch(name: string): string {
  const noDiacritics = name
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .split('')
    .filter((ch) => {
      const code = ch.codePointAt(0) || 0;
      return code < 0x0300 || code > 0x036f; // strip combining diacritical marks
    })
    .join('');
  return noDiacritics.replace(/\s+/g, ' ');
}

// --- Row <-> Model mapping ---

function rowToArticle(row: any, isLiked: boolean, isBookmarked: boolean): Article {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    summary: row.summary,
    content: row.content,
    author: {
      name: row.author_name,
      role: row.author_role,
      avatar: resolveAvatar(row.author_avatar),
      verified: row.author_verified,
    },
    publishedAt: row.published_at,
    readTimeMinutes: row.read_time_minutes,
    category: row.category,
    tags: row.tags || [],
    coverImage: row.cover_image,
    views: row.views,
    likes: row.likes,
    isLikedByUser: isLiked,
    isBookmarked: isBookmarked,
    isDeepAnalysis: row.is_deep_analysis,
    isTrending: row.is_trending,
    keyInsights: row.key_insights || [],
    videoSource: row.video_source || undefined,
    videoAspect: row.video_aspect || undefined,
  };
}

function articleToRow(article: Article) {
  return sanitizeDeep({
    id: article.id,
    title: article.title,
    slug: article.slug,
    summary: article.summary,
    content: article.content,
    author_name: article.author.name,
    author_role: article.author.role,
    author_avatar: article.author.avatar,
    author_verified: !!article.author.verified,
    published_at: article.publishedAt,
    read_time_minutes: article.readTimeMinutes,
    category: article.category,
    tags: article.tags,
    cover_image: article.coverImage,
    views: article.views,
    likes: article.likes,
    is_deep_analysis: !!article.isDeepAnalysis,
    is_trending: !!article.isTrending,
    key_insights: article.keyInsights || [],
    // Only sent when set (or being cleared), so saving plain articles keeps
    // working on a database that hasn't added the video_source column yet.
    ...(article.videoSource !== undefined ? { video_source: article.videoSource || null } : {}),
    ...(article.videoAspect !== undefined ? { video_aspect: article.videoAspect || null } : {}),
  });
}

function rowToExam(row: any): QuizExam {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    difficulty: row.difficulty,
    durationMinutes: row.duration_minutes,
    passScorePercent: row.pass_score_percent,
    questions: row.questions || [],
    createdAt: row.created_at,
    authorName: row.author_name,
    schoolName: row.school_name || undefined,
    className: row.class_name || undefined,
    roomPassword: row.room_password || undefined,
    hasPassword: row.has_password ?? !!row.room_password,
    grade: row.grade || undefined,
    schoolYear: row.school_year || undefined,
    deadlineAt: row.deadline_at || undefined,
    isArchived: row.is_archived || false,
    isDraft: row.is_draft || false,
    allowAnswerReview: row.allow_answer_review || false,
    participantsCount: row.participants_count,
    averageScore: row.average_score,
    sourceFile: row.source_file || undefined,
    isFeatured: row.is_featured,
    createdBy: row.created_by || undefined,
  };
}

// Postgres text/jsonb columns reject NUL bytes and most control characters
// (e.g. leftover junk from reading a binary .docx file as plain text), which
// would otherwise make the insert fail with an opaque error. Strip them here.
// Built at runtime from char codes (rather than a regex literal with escapes)
// so no raw control bytes end up sitting in this source file.
const CONTROL_CHAR_CODES = Array.from({ length: 32 }, (_, i) => i).filter((c) => c !== 9 && c !== 10 && c !== 13);
const CONTROL_CHARS_PATTERN = new RegExp('[' + CONTROL_CHAR_CODES.map((c) => String.fromCharCode(c)).join('') + ']', 'g');

function sanitizeDeep<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(CONTROL_CHARS_PATTERN, '') as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeDeep) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      result[key] = sanitizeDeep(val);
    }
    return result as T;
  }
  return value;
}

function examToRow(exam: QuizExam) {
  return sanitizeDeep({
    id: exam.id,
    title: exam.title,
    description: exam.description,
    category: exam.category,
    difficulty: exam.difficulty,
    duration_minutes: exam.durationMinutes,
    pass_score_percent: exam.passScorePercent,
    questions: exam.questions,
    created_at: exam.createdAt,
    author_name: exam.authorName,
    school_name: exam.schoolName || null,
    class_name: exam.className || null,
    room_password: exam.roomPassword || null,
    grade: exam.grade || null,
    school_year: exam.schoolYear || null,
    deadline_at: exam.deadlineAt || null,
    is_archived: !!exam.isArchived,
    is_draft: !!exam.isDraft,
    allow_answer_review: !!exam.allowAnswerReview,
    participants_count: exam.participantsCount,
    average_score: exam.averageScore,
    source_file: exam.sourceFile || null,
    is_featured: !!exam.isFeatured,
    created_by: exam.createdBy || null,
  });
}

function rowToAttempt(row: any): ExamAttempt {
  return {
    id: row.id,
    examId: row.exam_id,
    examTitle: row.exam_title,
    userId: row.user_id,
    userName: row.user_name,
    userAvatar: row.user_avatar,
    userRole: row.user_role || undefined,
    score: row.score,
    maxScore: row.max_score,
    percentage: row.percentage,
    passed: row.passed,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationSeconds: row.duration_seconds,
    answers: row.answers || [],
    flaggedQuestions: row.flagged_questions || [],
  };
}

function rowToExamDocument(row: any): ExamDocument {
  return {
    id: row.id,
    title: row.title,
    grade: row.grade || undefined,
    className: row.class_name || undefined,
    schoolYear: row.school_year || undefined,
    semester: row.semester || undefined,
    category: row.category || undefined,
    description: row.description || undefined,
    fileUrl: row.file_url,
    fileName: row.file_name,
    fileType: row.file_type,
    views: row.views,
    uploadedAt: row.uploaded_at,
  };
}

function rowToActivityLog(row: any): ActivityLog {
  return {
    id: row.id,
    createdAt: row.created_at,
    actorType: row.actor_type,
    actorName: row.actor_name,
    actorEmail: row.actor_email,
    actorId: row.actor_id,
    action: row.action,
    detail: row.detail,
  };
}

function rowToMeeting(row: any): Meeting {
  return {
    id: row.id,
    title: row.title,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
  };
}

// Identifies who is currently performing an action, for the activity log.
// No session at all means an anonymous guest/parent (no account exists for
// them); a session resolves to teacher or admin via their profile's is_admin
// flag, exactly like the rest of the app's RLS policies do.
async function resolveActor(): Promise<{
  actorType: 'guest' | 'teacher' | 'admin';
  actorId: string | null;
  actorEmail: string | null;
  actorName: string | null;
}> {
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return { actorType: 'guest', actorId: null, actorEmail: null, actorName: null };
  const { data: profile } = await supabase
    .from('profiles')
    .select('is_admin, full_name')
    .eq('id', user.id)
    .maybeSingle();
  return {
    actorType: profile?.is_admin ? 'admin' : 'teacher',
    actorId: user.id,
    actorEmail: user.email || null,
    actorName: profile?.full_name || user.email || null,
  };
}

// A stale/invalid login token makes PostgREST reject even public reads
// (401 PGRST301/PGRST303). Drop the broken local session and retry once as a
// guest so public lists (articles, exam rooms) still load instead of silently
// coming back empty.
async function withJwtRetry<R extends { error: { message: string } | null }>(run: () => PromiseLike<R>): Promise<R> {
  const result = await run();
  if (result.error && /JWT/i.test(result.error.message)) {
    await supabase.auth.signOut({ scope: 'local' });
    return await run();
  }
  return result;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToVideo(row: any): VideoItem {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    youtubeId: row.youtube_id ?? null,
    thumbnailUrl: row.thumbnail_url ?? null,
    description: row.description ?? '',
    category: row.category ?? 'Khác',
    createdAt: row.created_at,
  };
}

export const storageService = {
  // --- Activity Log ("Nhật Ký Hoạt Động" admin tab) ---
  // Fire-and-forget from call sites (never throws) — a logging failure should
  // never block the actual action (submitting an exam, saving an article...).
  async logActivity(action: string, opts?: { detail?: string; guestName?: string }): Promise<void> {
    try {
      const actor = await resolveActor();
      const actorName = actor.actorType === 'guest' ? (opts?.guestName?.trim() || 'Khách ẩn danh') : actor.actorName;
      const row = {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        actor_type: actor.actorType,
        actor_name: actorName,
        actor_email: actor.actorEmail,
        actor_id: actor.actorId,
        action,
        detail: opts?.detail || null,
      };
      const { error } = await supabase.from('activity_logs').insert(row);
      if (error) throw error;
    } catch (err) {
      console.error('Không ghi được nhật ký hoạt động:', err);
    }
  },

  async getActivityLogs(): Promise<ActivityLog[]> {
    const { data, error } = await supabase
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1000);
    if (error) throw error;
    return (data || []).map(rowToActivityLog);
  },

  // --- Articles ---
  async getArticles(): Promise<Article[]> {
    const { data, error } = await withJwtRetry(() =>
      supabase.from('articles').select('*').order('published_at', { ascending: false })
    );
    if (error) throw error;

    const likedIds = getLikedArticleIds();
    const offlineIds = new Set(this.getOfflineArticles().map((o) => o.article.id));
    return (data || []).map((row) => rowToArticle(row, likedIds.has(row.id), offlineIds.has(row.id)));
  },

  async getArticleById(id: string): Promise<Article | undefined> {
    const { data, error } = await supabase.from('articles').select('*').eq('id', id).maybeSingle();
    if (error || !data) return undefined;

    const likedIds = getLikedArticleIds();
    const offlineIds = new Set(this.getOfflineArticles().map((o) => o.article.id));
    return rowToArticle(data, likedIds.has(id), offlineIds.has(id));
  },

  async toggleArticleLike(articleId: string): Promise<{ likes: number; isLiked: boolean }> {
    const likedIds = getLikedArticleIds();
    const wasLiked = likedIds.has(articleId);

    const { data, error } = await supabase.from('articles').select('likes').eq('id', articleId).maybeSingle();
    if (error || !data) return { likes: 0, isLiked: wasLiked };

    const newLikes = Math.max(0, data.likes + (wasLiked ? -1 : 1));
    await supabase.from('articles').update({ likes: newLikes }).eq('id', articleId);

    if (wasLiked) likedIds.delete(articleId);
    else likedIds.add(articleId);
    setLikedArticleIds(likedIds);

    return { likes: newLikes, isLiked: !wasLiked };
  },

  async incrementArticleViews(articleId: string): Promise<void> {
    const { data } = await supabase.from('articles').select('views').eq('id', articleId).maybeSingle();
    if (data) {
      await supabase.from('articles').update({ views: (data.views || 0) + 1 }).eq('id', articleId);
    }
  },

  // Admin-only (enforced by RLS): create/update/delete articles.
  async createArticle(article: Article): Promise<void> {
    const { error } = await supabase.from('articles').insert(articleToRow(article));
    if (error) throw error;
  },

  async updateArticle(article: Article): Promise<void> {
    const { error } = await supabase.from('articles').update(articleToRow(article)).eq('id', article.id);
    if (error) throw error;
  },

  // --- "Tin Học" videos (read: everyone, write: admins via RLS) ---
  async getVideos(): Promise<VideoItem[]> {
    const { data, error } = await withJwtRetry(() =>
      supabase.from('videos').select('*').order('created_at', { ascending: false })
    );
    if (error) throw error;
    return (data || []).map(rowToVideo);
  },

  async saveVideo(video: Omit<VideoItem, 'id' | 'createdAt'> & { id?: string }): Promise<void> {
    const row = {
      title: video.title,
      url: video.url,
      youtube_id: video.youtubeId,
      thumbnail_url: video.thumbnailUrl,
      description: video.description || null,
      category: video.category,
    };
    if (video.id) {
      const { error } = await supabase.from('videos').update(row).eq('id', video.id);
      if (error) throw error;
    } else {
      const { data: auth } = await supabase.auth.getUser();
      const { error } = await supabase.from('videos').insert({
        ...row,
        id: `vid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        created_by: auth.user?.id ?? null,
      });
      if (error) throw error;
    }
    void this.logActivity(video.id ? 'Sửa video Tin Học' : 'Thêm video Tin Học', { detail: video.title });
  },

  async deleteVideo(video: VideoItem): Promise<void> {
    const { error } = await supabase.from('videos').delete().eq('id', video.id);
    if (error) throw error;
    void this.logActivity('Xoá video Tin Học', { detail: video.title });
  },

  async deleteArticle(articleId: string): Promise<void> {
    const { error } = await supabase.from('articles').delete().eq('id', articleId);
    if (error) throw error;
  },

  // --- Offline Articles Cache (local-only device cache) ---
  getOfflineArticles(): OfflineArticle[] {
    return safeGet<OfflineArticle[]>(LOCAL_KEYS.OFFLINE_ARTICLES, []);
  },

  isArticleSavedOffline(articleId: string): boolean {
    const offlineList = this.getOfflineArticles();
    return offlineList.some((item) => item.article.id === articleId);
  },

  saveArticleOffline(article: Article): OfflineArticle {
    const offlineList = this.getOfflineArticles();
    const existingIndex = offlineList.findIndex((item) => item.article.id === article.id);

    const contentString = JSON.stringify(article);
    const sizeKB = Math.max(1, Math.round(new Blob([contentString]).size / 1024));

    const offlineItem: OfflineArticle = {
      article: { ...article, isBookmarked: true },
      savedAt: new Date().toISOString(),
      sizeKB,
      cachedContent: article.content,
    };

    if (existingIndex >= 0) {
      offlineList[existingIndex] = offlineItem;
    } else {
      offlineList.unshift(offlineItem);
    }

    safeSet(LOCAL_KEYS.OFFLINE_ARTICLES, offlineList);
    return offlineItem;
  },

  removeArticleOffline(articleId: string): void {
    let offlineList = this.getOfflineArticles();
    offlineList = offlineList.filter((item) => item.article.id !== articleId);
    safeSet(LOCAL_KEYS.OFFLINE_ARTICLES, offlineList);
  },

  clearAllOfflineArticles(): void {
    safeSet(LOCAL_KEYS.OFFLINE_ARTICLES, []);
  },

  // --- Comments ---
  async getComments(articleId: string): Promise<Comment[]> {
    const { data, error } = await supabase
      .from('comments')
      .select('*')
      .eq('article_id', articleId)
      .order('created_at', { ascending: true });
    if (error) throw error;

    const likedIds = getLikedCommentIds();
    const rows = data || [];
    const byId = new Map<string, Comment>();
    for (const row of rows) {
      byId.set(row.id, {
        id: row.id,
        articleId: row.article_id,
        authorName: row.author_name,
        authorAvatar: resolveAvatar(row.author_avatar),
        authorRole: row.author_role,
        authorBadge: row.author_badge || undefined,
        content: row.content,
        createdAt: row.created_at,
        likes: row.likes,
        isLikedByUser: likedIds.has(row.id),
        replies: [],
      });
    }

    const roots: Comment[] = [];
    for (const row of rows) {
      const comment = byId.get(row.id)!;
      const parent = row.parent_id ? byId.get(row.parent_id) : undefined;
      if (parent) {
        if (!parent.replies) parent.replies = [];
        parent.replies.push(comment);
      } else {
        roots.push(comment);
      }
    }
    return roots;
  },

  async addComment(
    articleId: string,
    authorName: string,
    authorRole: string,
    content: string,
    parentId?: string
  ): Promise<Comment> {
    const row = {
      id: 'cmt-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
      article_id: articleId,
      parent_id: parentId || null,
      author_name: authorName.trim() || 'Kỹ sư Ẩn danh',
      author_avatar: DEFAULT_AVATAR,
      author_role: authorRole.trim() || 'Thành viên TechHub',
      content: content.trim(),
      created_at: new Date().toISOString(),
      likes: 0,
    };

    const { error } = await supabase.from('comments').insert(row);
    if (error) throw error;

    return {
      id: row.id,
      articleId,
      authorName: row.author_name,
      authorAvatar: resolveAvatar(row.author_avatar),
      authorRole: row.author_role,
      content: row.content,
      createdAt: row.created_at,
      likes: 0,
      replies: [],
    };
  },

  // Goes through a security-definer RPC (see supabase/auth.sql) instead of a
  // client-side read-then-write — comments no longer grant a blanket public
  // UPDATE (which used to let anyone overwrite any comment's content, not
  // just its like count).
  async toggleCommentLike(articleId: string, commentId: string): Promise<void> {
    const likedIds = getLikedCommentIds();
    const wasLiked = likedIds.has(commentId);

    const { error } = await supabase.rpc('increment_comment_likes', {
      p_comment_id: commentId,
      p_delta: wasLiked ? -1 : 1,
    });
    if (error) {
      console.error('Không cập nhật được lượt thích bình luận:', error);
      return;
    }

    if (wasLiked) likedIds.delete(commentId);
    else likedIds.add(commentId);
    setLikedCommentIds(likedIds);
  },

  // --- Quiz Exams ---
  // Reads go through the quiz_exams_public view (not the quiz_exams table
  // directly) — it masks room_password to null for anyone but the room's own
  // creator/admin, exposing only a safe hasPassword boolean to everyone else.
  // See supabase/auth.sql for the view + the RLS column revoke that backs it.
  async getExams(): Promise<QuizExam[]> {
    const { data, error } = await withJwtRetry(() =>
      supabase
        .from('quiz_exams_public')
        .select('*')
        .eq('is_archived', false)
        .eq('is_draft', false)
        .order('created_at', { ascending: false })
    );
    if (error) throw error;
    return (data || []).map(rowToExam);
  },

  // Admin management view needs archived (past-deadline) rooms too, so teachers
  // can still open their score list even after the room itself has closed.
  async getAllExamsIncludingArchived(): Promise<QuizExam[]> {
    const { data, error } = await supabase
      .from('quiz_exams_public')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map(rowToExam);
  },

  // Rooms past their deadline get archived to a PDF in the document library and
  // hidden from the active list. There's no background server, so this runs
  // lazily — called whenever someone opens the Quiz Room, almost always by a
  // student rather than the room's own owner/admin.
  async archiveExpiredExams(): Promise<void> {
    const { data: candidates, error } = await withJwtRetry(() =>
      supabase
        .from('quiz_exams_public')
        .select('id')
        .eq('is_archived', false)
        .not('deadline_at', 'is', null)
        .lt('deadline_at', new Date().toISOString())
    );
    if (error || !candidates || candidates.length === 0) return;

    for (const { id: examId } of candidates) {
      // The PDF's answer-key column needs the real correctOptionId values,
      // which quiz_exams_public no longer exposes to a non-owner (see
      // supabase/auth.sql) — this RPC hands back the full row instead, and
      // only for a room whose deadline has already passed, so nobody can
      // still be taking it.
      const { data: fullRows, error: fullError } = await supabase.rpc('get_exam_for_archival', {
        p_exam_id: examId,
      });
      if (fullError || !fullRows || fullRows.length === 0) continue;
      const exam = rowToExam(fullRows[0]);
      try {
        const pdfBlob = await generateExamPdfBlob(exam);
        const fileName = `${exam.title}.pdf`;
        const { fileUrl } = await this.uploadExamFileBlob(pdfBlob, 'pdf');
        // Goes through a security-definer RPC (see supabase/auth.sql) instead of
        // saveExamDocument + a direct quiz_exams update: exam_documents inserts
        // now require an authenticated caller, which this guest-triggered path
        // never is, and the RPC does the claim-and-insert atomically so two
        // guests racing to open the same expired room can't double-archive it.
        const { error: archiveError } = await supabase.rpc('archive_exam_as_document', {
          p_exam_id: exam.id,
          p_file_url: fileUrl,
          p_file_name: fileName,
        });
        if (archiveError) throw archiveError;
      } catch (err) {
        console.error(`Không thể lưu trữ đề thi hết hạn "${exam.title}":`, err);
      }
    }
  },

  async getExamById(examId: string): Promise<QuizExam | undefined> {
    const { data, error } = await withJwtRetry(() =>
      supabase.from('quiz_exams_public').select('*').eq('id', examId).maybeSingle()
    );
    if (error || !data) return undefined;
    return rowToExam(data);
  },

  // Deliberately insert-or-update instead of .upsert(): Postgres requires
  // table-wide SELECT for the "INSERT ... ON CONFLICT DO UPDATE" upsert uses
  // internally, which the security migration's table-wide SELECT revoke on
  // quiz_exams (see supabase/auth.sql) now blocks. A plain UPDATE filtered by
  // .eq('id', ...) only needs SELECT on the `id` column, which is granted.
  async saveExam(exam: QuizExam, isNew: boolean): Promise<void> {
    if (isNew) {
      const { error } = await supabase.from('quiz_exams').insert(examToRow(exam));
      if (error) throw error;
    } else {
      const { error } = await supabase.from('quiz_exams').update(examToRow(exam)).eq('id', exam.id);
      if (error) throw error;
    }
  },

  async deleteExam(examId: string): Promise<void> {
    const { error } = await supabase.from('quiz_exams').delete().eq('id', examId);
    if (error) throw error;
  },

  // Server-side password check (Postgres RPC, see supabase/auth.sql) — the raw
  // room_password never has to round-trip to the client to verify an attempt.
  async verifyRoomPassword(examId: string, passwordAttempt: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('verify_room_password', {
      p_exam_id: examId,
      p_password: passwordAttempt,
    });
    if (error) {
      console.error('Không kiểm tra được mật khẩu phòng thi:', error);
      return false;
    }
    return !!data;
  },

  // There's no student login, so "already took this exam" is checked against
  // exam_attempts by name (case-insensitive) rather than a real account — a
  // student who retypes their name slightly differently can still get back in.
  // Goes through a security-definer RPC (see supabase/auth.sql) instead of a
  // raw SELECT, since exam_attempts is no longer publicly readable (it holds
  // every student's scores/answers, not just names).
  async hasStudentCompletedExam(examId: string, studentName: string): Promise<boolean> {
    const target = normalizeNameForMatch(studentName);
    if (!target) return false;
    const { data, error } = await supabase.rpc('has_student_completed_exam', {
      p_exam_id: examId,
      p_student_name: studentName,
    });
    if (error) {
      console.error('Không kiểm tra được lượt thi trước đó:', error);
      return false;
    }
    return !!data;
  },

  // --- Exam Attempts & Admin Progress Analytics ---
  async getAttempts(): Promise<ExamAttempt[]> {
    const { data, error } = await supabase
      .from('exam_attempts')
      .select('*')
      .order('completed_at', { ascending: false });
    if (error) throw error;
    return (data || []).map(rowToAttempt);
  },

  // Grading happens entirely server-side now (see submit_exam_attempt in
  // supabase/auth.sql): the client only sends what the student actually
  // picked, never a score. The RPC reads the real answer key, computes
  // score/percentage/passed, writes the exam_attempts row itself, and hands
  // back just the aggregate — direct client inserts into exam_attempts are no
  // longer allowed, so a student can no longer submit a forged score via the
  // REST API.
  async submitExamAttempt(params: {
    attemptId: string;
    examId: string;
    userId: string;
    userName: string;
    userAvatar: string;
    userRole?: string;
    startedAt: string;
    completedAt: string;
    durationSeconds: number;
    selectedAnswers: { questionId: string; selectedOptionId: string }[];
    flaggedQuestions?: string[];
  }): Promise<{ score: number; maxScore: number; percentage: number; passed: boolean; review: ReviewedQuestion[] | null }> {
    const { data, error } = await supabase.rpc('submit_exam_attempt', {
      p_attempt_id: params.attemptId,
      p_exam_id: params.examId,
      p_user_id: params.userId,
      p_user_name: params.userName,
      p_user_avatar: params.userAvatar,
      p_user_role: params.userRole || null,
      p_started_at: params.startedAt,
      p_completed_at: params.completedAt,
      p_duration_seconds: params.durationSeconds,
      p_selected_answers: params.selectedAnswers,
      p_flagged_questions: params.flaggedQuestions || [],
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return {
      score: row.score,
      maxScore: row.max_score,
      percentage: Number(row.percentage),
      passed: row.passed,
      review: row.review || null,
    };
  },

  // --- Exam Document Library ("Kho đề thi kiểm tra" — real .docx/.pdf files) ---
  async getExamDocuments(): Promise<ExamDocument[]> {
    const { data, error } = await supabase
      .from('exam_documents')
      .select('*')
      .order('uploaded_at', { ascending: false });
    if (error) throw error;
    return (data || []).map(rowToExamDocument);
  },

  // Single-row lookup for the /de-thi/{id} deep link — avoids fetching the
  // whole library just to resolve one shared/bookmarked/Google-referred URL.
  async getExamDocumentById(id: string): Promise<ExamDocument | null> {
    const { data, error } = await supabase.from('exam_documents').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? rowToExamDocument(data) : null;
  },

  // Exact-title lookup — lets "Lưu vào Kho Đề Thi" from the exam editor detect a
  // duplicate and refuse before uploading another copy of the file. Plain `eq`
  // (not `ilike`) so a title containing "%"/"_" can't be misread as a wildcard.
  async findExamDocumentByTitle(title: string): Promise<ExamDocument | null> {
    const { data, error } = await supabase
      .from('exam_documents')
      .select('*')
      .eq('title', title.trim())
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToExamDocument(data) : null;
  },

  async uploadExamFile(file: File): Promise<{ fileUrl: string; fileName: string; fileType: string }> {
    const ext = file.name.split('.').pop()?.toLowerCase() || 'bin';
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('exam-files').upload(path, file);
    if (error) throw error;
    const { data } = supabase.storage.from('exam-files').getPublicUrl(path);
    return { fileUrl: data.publicUrl, fileName: file.name, fileType: ext };
  },

  async uploadExamFileBlob(blob: Blob, ext: string): Promise<{ fileUrl: string }> {
    const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('exam-files').upload(path, blob, {
      contentType: blob.type || 'application/octet-stream',
    });
    if (error) throw error;
    const { data } = supabase.storage.from('exam-files').getPublicUrl(path);
    return { fileUrl: data.publicUrl };
  },

  // Images pasted/inserted into article content share the public exam-files bucket,
  // kept apart under their own folder.
  async uploadArticleImage(blob: Blob): Promise<string> {
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '') || 'png';
    const path = `article-images/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('exam-files').upload(path, blob, {
      contentType: blob.type || 'image/png',
    });
    if (error) throw error;
    const { data } = supabase.storage.from('exam-files').getPublicUrl(path);
    return data.publicUrl;
  },

  async saveExamDocument(doc: ExamDocument): Promise<void> {
    const row = {
      id: doc.id,
      title: doc.title,
      grade: doc.grade || null,
      class_name: doc.className || null,
      school_year: doc.schoolYear || null,
      semester: doc.semester || null,
      category: doc.category || null,
      description: doc.description || null,
      file_url: doc.fileUrl,
      file_name: doc.fileName,
      file_type: doc.fileType,
      views: doc.views,
      uploaded_at: doc.uploadedAt,
    };
    const { error } = await supabase.from('exam_documents').upsert(row);
    if (error) throw error;
  },

  async deleteExamDocument(docId: string): Promise<void> {
    const { error } = await supabase.from('exam_documents').delete().eq('id', docId);
    if (error) throw error;
  },

  // Goes through a security-definer RPC (see supabase/auth.sql) instead of a
  // client-side read-then-write — exam_documents no longer grants a blanket
  // public UPDATE (which used to let anyone rewrite any document's metadata,
  // e.g. swap file_url, not just its view count).
  async incrementExamDocumentViews(docId: string): Promise<void> {
    const { error } = await supabase.rpc('increment_exam_document_views', { p_doc_id: docId });
    if (error) console.error('Không cập nhật được lượt xem tài liệu:', error);
  },

  // --- Contact Messages ("Liên Hệ Hệ Thống" page) ---
  async sendContactMessage(title: string, content: string, email: string): Promise<void> {
    const row = {
      id: 'contact-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      title: title.trim(),
      content: content.trim(),
      email: email.trim(),
      created_at: new Date().toISOString(),
    };
    const { error } = await supabase.from('contact_messages').insert(row);
    if (error) throw error;
  },

  // A meeting counts as live while it isn't ended and someone has had its page
  // open within this window (the page heartbeats via touchMeeting).
  MEETING_ACTIVE_WINDOW_MS: 5 * 60_000,

  async createMeeting(id: string, title: string | null, createdByName: string | null): Promise<void> {
    const { error } = await supabase
      .from('meetings')
      .insert({ id, title: title || null, created_by_name: createdByName || null });
    if (!error) return;
    if (error.code !== '23505') throw error;
    // The id is a Google Meet code, which a host may reuse (e.g. a recurring meeting
    // link): reopen their own earlier row. RLS lets only its host update it, so a code
    // someone else already posted updates nothing.
    const now = new Date().toISOString();
    const { data, error: updateError } = await supabase
      .from('meetings')
      .update({ title: title || null, created_by_name: createdByName || null, created_at: now, last_active_at: now, ended_at: null })
      .eq('id', id)
      .select('id');
    if (updateError) throw updateError;
    if (!data || data.length === 0) throw new Error('MEETING_TAKEN');
  },

  // Also how joining validates a room: false if it doesn't exist or was ended.
  async touchMeeting(id: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('touch_meeting', { p_id: id });
    if (error) throw error;
    return !!data;
  },

  async endMeeting(id: string): Promise<void> {
    const { error } = await supabase.from('meetings').update({ ended_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
  },

  async getMeeting(id: string): Promise<Meeting | null> {
    const { data, error } = await supabase.rpc('get_meeting', { p_id: id });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return row ? rowToMeeting(row) : null;
  },

  // Via an RPC so signed-out guests see live rooms too. Falls back to the direct
  // table read (signed-in only) if the RPC hasn't been deployed yet.
  async getActiveMeetings(): Promise<Meeting[]> {
    const rpc = await supabase.rpc('list_active_meetings');
    if (!rpc.error) return ((rpc.data as any[]) || []).map(rowToMeeting);
    if (rpc.error.code !== 'PGRST202') throw rpc.error;

    const cutoff = new Date(Date.now() - this.MEETING_ACTIVE_WINDOW_MS).toISOString();
    const { data, error } = await supabase
      .from('meetings')
      .select('*')
      .is('ended_at', null)
      .gt('last_active_at', cutoff)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map(rowToMeeting);
  },

  async getMyOpenMeetings(userId: string): Promise<Meeting[]> {
    const { data, error } = await supabase
      .from('meetings')
      .select('*')
      .eq('created_by', userId)
      .is('ended_at', null)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;
    return (data || []).map(rowToMeeting);
  },

  async countActiveMeetings(): Promise<number> {
    const { data, error } = await supabase.rpc('count_active_meetings');
    if (error) throw error;
    return Number(data) || 0;
  },

  async getContactMessages(): Promise<ContactMessage[]> {
    const { data, error } = await supabase
      .from('contact_messages')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((row) => ({
      id: row.id,
      title: row.title,
      content: row.content,
      email: row.email,
      createdAt: row.created_at,
    }));
  },

  // --- Simulated Offline Mode Toggle (local-only) ---
  getIsSimulatedOffline(): boolean {
    return safeGet<boolean>(LOCAL_KEYS.SIMULATED_OFFLINE, false);
  },

  isOfflineMode(): boolean {
    return this.getIsSimulatedOffline();
  },

  setSimulatedOffline(isOffline: boolean): void {
    safeSet(LOCAL_KEYS.SIMULATED_OFFLINE, isOffline);
  },

  setOfflineMode(isOffline: boolean): void {
    this.setSimulatedOffline(isOffline);
  },

  async toggleLikeArticle(articleId: string): Promise<{ likes: number; isLiked: boolean }> {
    return this.toggleArticleLike(articleId);
  },

  // --- Site visit counter (footer stat) ---
  async getTotalVisits(): Promise<number> {
    const { data, error } = await supabase.from('site_visits').select('total_count').eq('id', 1).maybeSingle();
    if (error || !data) return 0;
    return Number(data.total_count) || 0;
  },

  // Increments via a security-definer RPC (see supabase/auth.sql) rather than
  // a direct UPDATE, so no client can write an arbitrary count to the table.
  async incrementSiteVisit(): Promise<number> {
    const { data, error } = await supabase.rpc('increment_site_visit');
    if (error) throw error;
    return Number(data) || 0;
  },

  // Admin-only aggregated anonymous visit stats (see get_visit_stats in auth.sql).
  async getVisitStats(days: number): Promise<VisitStats> {
    const { data, error } = await supabase.rpc('get_visit_stats', { p_days: days });
    if (error) throw error;
    const d = (data || {}) as Partial<VisitStats>;
    return {
      total: Number(d.total) || 0,
      device: d.device || [],
      os: d.os || [],
      browser: d.browser || [],
      city: d.city || [],
      path: d.path || [],
      hour: d.hour || [],
      day: d.day || [],
    };
  },
};

export interface VisitStatRow<L = string> {
  label: L;
  count: number;
}

export interface VisitStats {
  total: number;
  device: VisitStatRow[];
  os: VisitStatRow[];
  browser: VisitStatRow[];
  city: VisitStatRow[];
  path: VisitStatRow[];
  hour: VisitStatRow<number>[];
  day: VisitStatRow[];
}
