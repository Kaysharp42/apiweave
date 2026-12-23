import { useMemo } from "react";
import { BookOpen, Check, Circle, CircleDot, Search } from "lucide-react";
import { Button } from "./atoms/Button";
import { Card } from "./molecules/Card";
import { EmptyState } from "./molecules/EmptyState";
import { SearchInput } from "./molecules/SearchInput";
import { searchTutorialLessons } from "../constants/tutorials/curriculum";
import type { LessonRowProps, TutorialLibraryProps } from "../types";

/**
 * One lesson row. Completed shows a check; the lesson the reader last opened
 * and has not finished shows an in-progress dot; everything else is not
 * started. Titles wrap rather than truncate so a long title stays readable in
 * a narrow library. It takes `ListRow`'s measurements and selection: a real
 * button with a hover wash and `aria-current`, never an accent border.
 */
function LessonRow({
  lesson,
  isComplete,
  isActive,
  onSelect,
  context,
  summary,
  inProgress = false,
}: LessonRowProps & { readonly inProgress?: boolean }) {
  const status = isComplete ? "Completed" : inProgress ? "In progress" : "Not started";
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(lesson.id)}
        aria-current={isActive ? "true" : undefined}
        className={[
          "flex min-h-11 w-full items-start gap-3 rounded-(--aw-radius-md) px-2.5 py-2.5 text-left transition-colors duration-chrome-fast ease-chrome",
          "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:-outline-offset-2",
          isActive ? "bg-surface-hover" : "hover:bg-surface-hover",
        ].join(" ")}
      >
        <span className="mt-0.5 shrink-0" aria-hidden="true">
          {isComplete ? (
            <Check className="h-4 w-4 text-status-success" />
          ) : inProgress ? (
            <CircleDot className="h-4 w-4 text-primary" />
          ) : (
            <Circle className="h-4 w-4 text-text-secondary" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-body font-medium leading-snug text-text-primary">
            {lesson.title}
          </span>
          <span className="mt-0.5 block text-xs text-text-secondary">
            {summary ?? `${status} · ${lesson.durationMinutes} min`}
          </span>
          {context !== undefined && (
            <span className="mt-0.5 block text-xs text-text-secondary">
              {context}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function ChapterOutline({
  chapters,
  activeLessonId,
  completedLessonIds,
  lastLessonId,
  onSelectLesson,
}: {
  readonly chapters: TutorialLibraryProps["chapters"];
  readonly activeLessonId: string | null;
  readonly completedLessonIds: ReadonlySet<string>;
  readonly lastLessonId: string | null;
  readonly onSelectLesson: (lessonId: string) => void;
}) {
  return (
    <nav aria-label="Lessons">
      {chapters.map((chapter) => (
        <div key={chapter.id} className="mb-4">
          <h2 className="px-2.5 pb-1 text-xs font-semibold text-text-secondary">
            {chapter.title}
          </h2>
          <ul className="space-y-0.5">
            {chapter.lessons.map((lesson) => (
              <LessonRow
                key={lesson.id}
                lesson={lesson}
                isComplete={completedLessonIds.has(lesson.id)}
                inProgress={
                  !completedLessonIds.has(lesson.id) &&
                  lesson.id === lastLessonId
                }
                isActive={lesson.id === activeLessonId}
                onSelect={onSelectLesson}
              />
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Title, completion progress and the search field. The workspace exit lives
 * in the page's drag row, so it is not repeated here. */
function LibraryHeader({
  headingRef,
  progress,
  query,
  onQueryChange,
}: {
  headingRef: TutorialLibraryProps["headingRef"];
  progress: TutorialLibraryProps["progress"];
  query: string;
  onQueryChange: (value: string) => void;
}) {
  return (
    <div className="shrink-0 space-y-3 pb-3">
      <div className="min-w-0">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="font-display text-title font-semibold tracking-[-0.01em] text-text-primary"
        >
          Tutorials
        </h1>
        <p className="mt-1 text-body text-text-secondary">
          Learn the workflow, one feature at a time.
        </p>
        <p className="mt-1 text-xs text-text-secondary">
          {progress.completed} of {progress.total} completed
        </p>
      </div>
      <SearchInput
        value={query}
        onChange={onQueryChange}
        placeholder="Search lessons…"
        size="sm"
        aria-label="Search lessons"
      />
    </div>
  );
}

/** The resume-or-start card, with copy that depends on how far the reader has
 * gotten. Hidden while searching. */
function LibraryResumeCard({
  resume,
  onSelectLesson,
}: {
  resume: NonNullable<TutorialLibraryProps["resume"]>;
  onSelectLesson: (lessonId: string) => void;
}) {
  const title = resume.allComplete
    ? "You've finished every lesson"
    : resume.started
      ? "Continue where you left off"
      : "Start here";
  const description = resume.allComplete
    ? "Revisit any lesson whenever you like."
    : "Pick up the lesson and follow along.";
  const buttonLabel = resume.allComplete
    ? "Revisit lesson"
    : resume.started
      ? "Continue"
      : "Start lesson";

  return (
    <div className="mb-4">
      <Card title={title}>
        <div className="min-w-0">
          <p className="text-body font-medium text-text-primary">
            {resume.title}
          </p>
          <p className="mt-0.5 text-xs text-text-secondary">{description}</p>
          <Button
            variant="primary"
            size="sm"
            className="mt-2"
            onClick={() => onSelectLesson(resume.lessonId)}
          >
            {buttonLabel}
          </Button>
        </div>
      </Card>
    </div>
  );
}

/** Search results (or the no-matches empty state) when searching; the
 * chapter outline otherwise. */
function LibraryResults({
  isSearching,
  query,
  results,
  activeLessonId,
  completedLessonIds,
  onSelectLesson,
  onQueryChange,
  chapters,
  lastLessonId,
}: {
  isSearching: boolean;
  query: string;
  results: ReturnType<typeof searchTutorialLessons>;
  activeLessonId: string | null;
  completedLessonIds: ReadonlySet<string>;
  onSelectLesson: (lessonId: string) => void;
  onQueryChange: (value: string) => void;
  chapters: TutorialLibraryProps["chapters"];
  lastLessonId: string | null;
}) {
  if (!isSearching) {
    return (
      <ChapterOutline
        chapters={chapters}
        activeLessonId={activeLessonId}
        completedLessonIds={completedLessonIds}
        lastLessonId={lastLessonId}
        onSelectLesson={onSelectLesson}
      />
    );
  }

  if (results.length === 0) {
    return (
      <EmptyState
        icon={
          <Search
            className="h-10 w-10 text-text-secondary"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        }
        title="No lessons match"
        description="Try a different term, or clear the search to browse every chapter."
        action={
          <Button variant="secondary" size="sm" onClick={() => onQueryChange("")}>
            Clear search
          </Button>
        }
      />
    );
  }

  return (
    <div>
      <p className="px-2.5 pb-2 text-xs text-text-secondary">
        {results.length} {results.length === 1 ? "lesson" : "lessons"} match “
        {query.trim()}”.
      </p>
      <ul className="space-y-0.5">
        {results.map((result) => (
          <LessonRow
            key={result.lesson.id}
            lesson={result.lesson}
            isComplete={completedLessonIds.has(result.lesson.id)}
            isActive={result.lesson.id === activeLessonId}
            onSelect={onSelectLesson}
            context={result.chapterTitle}
            summary={result.lesson.summary}
          />
        ))}
      </ul>
    </div>
  );
}

/**
 * The searchable lesson library. On wide layouts it sits beside the article;
 * on compact layouts it is the whole view.
 *
 * The search text is owned by the page (not local state) so a compact trip
 * from a search result into the lesson and back through "All lessons" does not
 * silently clear the query. The whole library — resume card, results and the
 * offline note — shares one scroll container, so nothing is pinned out of
 * reach in a short window.
 */
export function TutorialLibrary({
  chapters,
  activeLessonId,
  completedLessonIds,
  progress,
  resume,
  query,
  onQueryChange,
  headingRef,
  lastLessonId,
  onSelectLesson,
}: TutorialLibraryProps) {
  const results = useMemo(() => searchTutorialLessons(query), [query]);
  const isSearching = query.trim().length > 0;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <LibraryHeader
        headingRef={headingRef}
        progress={progress}
        query={query}
        onQueryChange={onQueryChange}
      />

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pb-4">
        {resume !== null && !isSearching && (
          <LibraryResumeCard resume={resume} onSelectLesson={onSelectLesson} />
        )}

        <LibraryResults
          isSearching={isSearching}
          query={query}
          results={results}
          activeLessonId={activeLessonId}
          completedLessonIds={completedLessonIds}
          onSelectLesson={onSelectLesson}
          onQueryChange={onQueryChange}
          chapters={chapters}
          lastLessonId={lastLessonId}
        />

        <p className="mt-4 inline-flex items-center gap-1.5 px-2.5 text-2xs text-text-secondary">
          <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Lessons are bundled and readable offline.
        </p>
      </div>
    </div>
  );
}
