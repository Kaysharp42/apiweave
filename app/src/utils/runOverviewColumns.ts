import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import { RUN_STRIP_COMPACT_SLOTS } from "../constants/runStrip";
import type { RunOverviewColumns } from "../types/RunOverviewColumns";
import type { TextMeasurer } from "../types/TextMeasurer";
import { formatRunDuration } from "./formatRunTime";
import { formatRunClock, paceChange, projectStatusText, workflowStatusText } from "./runOverviewText";

/** A strip's mark is 12px wide; in the wide layout marks may overlap down to this pitch, as the strip has always allowed. */
const WIDE_MARK_PITCH_PX = 6;
const NARROW_MARK_PITCH_PX = 12;
/** A strip this wide or wider draws every slot: the container query in RunStrip. */
const FULL_STRIP_PX = 180;
const MAX_STRIP_PX = 384;
const STRIP_PADDING_PX = 12;
/** The glyph, the actions and the fixed padding around a name inside its cell. */
const CHEVRON_PX = 22;
const WORKFLOW_INDENT_PX = 20;
const COUNT_GAP_PX = 8;
const RATE_BADGE_PX = 56;
const CHANGE_ICON_PX = 20;
/** Slack for the tabular figures and rounding a canvas measurement cannot see. */
const SLACK_PX = 6;
/** The widest a single name or status asks for; past it the text truncates and shows its tooltip. */
const MAX_NAME_PX = 560;
const MAX_STATUS_PX = 140;
const MAX_CHANGE_PX = 200;
/** The name's share of free space counts this many times its width: the other columns are read after it. */
const NAME_WEIGHT = 3;
/** Under pressure a flexible column shrinks to this, or to its content when that is less. */
const MIN_NAME_PX = 160;
const MIN_STATUS_PX = 104;
/** The wide layout keeps this much of a Status or Change that is longer, so its usual texts read in full before the name shrinks. */
const READABLE_STATUS_PX = 170;
const READABLE_CHANGE_PX = 190;


/** Weight and size of each text the table measures; the family is the document's. */
const GROUP_NAME_FONT = "600 13px";
const WORKFLOW_NAME_FONT = "500 13px";
const SMALL_FONT = "400 12px";

function groupCount(count: number): string {
  return `${count} workflow${count === 1 ? "" : "s"}`;
}

const px = (value: number): string => `${Math.round(value)}px`;

/** A flexible track: its content's width as its share of the free space, never under `min`. */
const flexible = (content: number, min: number, weight = 1): string =>
  `minmax(${px(Math.min(content, min))}, ${Math.max(1, Math.round(content * weight))}fr)`;

/** The widest text each column holds so far, and which optional columns any row fills. */
function emptyContent(width: TextMeasurer) {
  return {
    name: width("Project and workflow", SMALL_FONT),
    statusText: 0,
    statusRate: false,
    narrowStatus: 0,
    lastRun: width("Last run", SMALL_FONT),
    usual: width("Usual", SMALL_FONT),
    change: 0,
    hasStrip: false,
    hasLastRun: false,
    hasUsual: false,
  };
}

function noteLastRun(content: ReturnType<typeof emptyContent>, lastRunAt: string | null, width: TextMeasurer): void {
  if (lastRunAt === null) return;
  content.hasLastRun = true;
  content.lastRun = Math.max(content.lastRun, width(formatRunClock(lastRunAt), SMALL_FONT));
}

function measureGroup(content: ReturnType<typeof emptyContent>, group: RunOverviewGroup, width: TextMeasurer): void {
  const groupName = group.name ?? "Not in a project";
  content.name = Math.max(
    content.name,
    CHEVRON_PX + width(groupName, GROUP_NAME_FONT) + COUNT_GAP_PX + width(groupCount(group.workflows.length), SMALL_FONT),
  );
  const status = width(projectStatusText(group).text, SMALL_FONT);
  content.statusText = Math.max(content.statusText, status);
  content.narrowStatus = Math.max(content.narrowStatus, status);
  if (group.projectId !== null && group.marks.length > 0) content.hasStrip = true;
  noteLastRun(content, group.lastRunAt, width);
}

function measureWorkflow(content: ReturnType<typeof emptyContent>, workflow: RunOverviewWorkflow, width: TextMeasurer): void {
  content.name = Math.max(content.name, WORKFLOW_INDENT_PX + CHEVRON_PX + width(workflow.name, WORKFLOW_NAME_FONT));
  const textWidth = width(workflowStatusText(workflow).text, SMALL_FONT);
  const changed = paceChange(workflow);
  const changedWidth = changed === null ? 0 : width(changed.text, SMALL_FONT);
  content.statusText = Math.max(content.statusText, textWidth);
  // Narrow, the change replaces a plain "Passed".
  content.narrowStatus = Math.max(content.narrowStatus, textWidth, changedWidth);
  if (workflow.marks.length > 0) {
    content.hasStrip = true;
    const decided = workflow.marks.filter((mark) => mark.status === "completed" || mark.status === "failed").length;
    if (decided >= 2) content.statusRate = true;
  }
  noteLastRun(content, workflow.lastRunAt, width);
  if (workflow.pace.usualMs !== null) {
    content.hasUsual = true;
    content.usual = Math.max(content.usual, width(formatRunDuration(workflow.pace.usualMs), SMALL_FONT));
  }
  if (changed !== null) content.change = Math.max(content.change, CHANGE_ICON_PX + changedWidth);
}

/**
 * Sizes Home's run table to what it holds, the same for every row: the name
 * and status columns share the free space in proportion to their longest text
 * (the name weighted heavier, since it is what a row is for); the wide layout
 * instead gives each column what it measured and no more, the strip is as wide as its slots,
 * and a column no row fills is dropped. Row heights are fixed, so this runs
 * once per overview rather than per row.
 */
export function runOverviewColumns(overview: RunOverview, measure: TextMeasurer, family: string): RunOverviewColumns {
  const width: TextMeasurer = (text, font) => measure(text, `${font} ${family}`);
  const content = emptyContent(width);
  for (const group of overview.groups) {
    measureGroup(content, group, width);
    for (const workflow of group.workflows) measureWorkflow(content, workflow, width);
  }
  const { name, statusText, statusRate, narrowStatus, lastRun, usual, change, hasStrip, hasLastRun, hasUsual } = content;

  const slots = overview.runsPerWorkflow;
  const wideStrip = Math.min(MAX_STRIP_PX, Math.max(FULL_STRIP_PX, slots * WIDE_MARK_PITCH_PX + STRIP_PADDING_PX));
  const narrowStrip = Math.min(slots, RUN_STRIP_COMPACT_SLOTS) * NARROW_MARK_PITCH_PX + STRIP_PADDING_PX;
  const hasChange = change > 0;

  const nameWidth = Math.min(MAX_NAME_PX, name + SLACK_PX);
  const wideStatus = Math.min(MAX_STATUS_PX, statusText + SLACK_PX) + (statusRate ? RATE_BADGE_PX : 0);
  const narrowStatusWidth = Math.min(MAX_STATUS_PX, narrowStatus + SLACK_PX);

  const narrowTracks = ["1rem", flexible(nameWidth, MIN_NAME_PX, NAME_WEIGHT), ...(hasStrip ? [px(narrowStrip)] : []), flexible(narrowStatusWidth, MIN_STATUS_PX), "1.5rem"];
  // Wide: no column grows past what it measured, and the room left over goes after the last one. Short of room,
  // Status and Change keep enough to read ("Failing since 2:46 PM") before the name gives up the rest.
  const changeWidth = Math.min(MAX_CHANGE_PX, change + SLACK_PX);
  const wideTracks = [
    "1rem",
    `minmax(${px(Math.min(nameWidth, MIN_NAME_PX))}, ${px(nameWidth)})`,
    ...(hasStrip ? [px(wideStrip)] : []),
    ...(hasLastRun ? [px(lastRun + SLACK_PX)] : []),
    ...(hasUsual ? [px(usual + SLACK_PX)] : []),
    `minmax(${px(Math.min(wideStatus, READABLE_STATUS_PX))}, ${px(wideStatus)})`,
    ...(hasChange ? [`minmax(${px(Math.min(changeWidth, READABLE_CHANGE_PX))}, ${px(changeWidth)})`] : []),
    "minmax(1.5rem, 1fr)",
  ];
  return { strip: hasStrip, lastRun: hasLastRun, usual: hasUsual, change: hasChange, narrow: narrowTracks.join(" "), wide: wideTracks.join(" ") };
}

/** A canvas-backed measurer; without a canvas (a test DOM) it estimates from the font size. */
export function canvasTextMeasurer(): TextMeasurer {
  const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  return (text, font) => {
    if (!context) return text.length * 7;
    context.font = font;
    return context.measureText(text).width;
  };
}
