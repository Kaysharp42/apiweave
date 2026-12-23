import { useState, type ElementType } from "react";
import { Link, useLocation } from "react-router";
import {
  BookOpen,
  Copy,
  Info,
  Sparkles,
  CheckCircle,
  Type,
  Hash,
  Calendar,
  Clock,
  Code,
  ChevronDown,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "./atoms/Badge";
import { Button } from "./atoms/Button";
import { EmptyState } from "./molecules/EmptyState";
import { SearchInput } from "./molecules/SearchInput";
import {
  PanelTipsButton,
  PanelTipsCode,
  PanelTipsSection,
  PanelTipsSheet,
} from "./molecules/PanelTips";
import { usePanelTips } from "../hooks/usePanelTips";
import { tutorialLessonHref } from "../constants/tutorials/curriculum";
import { resolveTutorialScope } from "../utils/tutorialScope";

interface DynamicFunction {
  name: string;
  syntax: string;
  example: string;
  result: string;
  description: string;
  default: string;
}

type FunctionCategory = "string" | "number" | "date" | "time" | "identifier";

const functions: Record<FunctionCategory, DynamicFunction[]> = {
  string: [
    {
      name: "randomString",
      syntax: "randomString(length)",
      example: "randomString(10)",
      result: "aBcD1eFg2H",
      description: "Alphanumeric random string",
      default: "length = 10",
    },
    {
      name: "randomEmail",
      syntax: "randomEmail()",
      example: "randomEmail()",
      result: "aBcD@example.com",
      description: "Random email address",
      default: "N/A",
    },
    {
      name: "randomAlpha",
      syntax: "randomAlpha(length)",
      example: "randomAlpha(8)",
      result: "aBcDeFgH",
      description: "Letters only, no numbers",
      default: "length = 10",
    },
    {
      name: "randomNumeric",
      syntax: "randomNumeric(length)",
      example: "randomNumeric(6)",
      result: "123456",
      description: "Digits only",
      default: "length = 10",
    },
    {
      name: "randomHex",
      syntax: "randomHex(length)",
      example: "randomHex(8)",
      result: "a1b2c3d4",
      description: "Hexadecimal string",
      default: "length = 16",
    },
  ],
  number: [
    {
      name: "randomNumber",
      syntax: "randomNumber(size)",
      example: "randomNumber(6)",
      result: "123456",
      description: "N-digit random number",
      default: "size = 6",
    },
    {
      name: "randomChoice",
      syntax: "randomChoice(options)",
      example: "randomChoice(active,inactive,pending)",
      result: "inactive",
      description: "Pick one from comma-separated list",
      default: "Required",
    },
  ],
  date: [
    {
      name: "date",
      syntax: "date(format)",
      example: "date()",
      result: "2025-10-30",
      description: "Current date with format",
      default: "format = %Y-%m-%d",
    },
    {
      name: "futureDate",
      syntax: "futureDate(days, format)",
      example: "futureDate(7)",
      result: "2025-11-06",
      description: "Date N days in the future",
      default: "days = 1, format = %Y-%m-%d",
    },
    {
      name: "pastDate",
      syntax: "pastDate(days, format)",
      example: "pastDate(30)",
      result: "2025-09-30",
      description: "Date N days in the past",
      default: "days = 1, format = %Y-%m-%d",
    },
  ],
  time: [
    {
      name: "timestamp",
      syntax: "timestamp()",
      example: "timestamp()",
      result: "1730290800",
      description: "Unix timestamp (seconds since epoch)",
      default: "N/A",
    },
    {
      name: "iso_timestamp",
      syntax: "iso_timestamp()",
      example: "iso_timestamp()",
      result: "2025-10-30T14:30:45.123456",
      description: "ISO 8601 format timestamp",
      default: "N/A",
    },
  ],
  identifier: [
    {
      name: "uuid",
      syntax: "uuid()",
      example: "uuid()",
      result: "550e8400-e29b-41d4-a716-446655440000",
      description: "UUID v4 (universally unique identifier)",
      default: "N/A",
    },
  ],
};

const categoryIcons: Record<FunctionCategory, ElementType> = {
  string: Type,
  number: Hash,
  date: Calendar,
  time: Clock,
  identifier: Code,
};

const categoryTitles: Record<FunctionCategory, string> = {
  string: "String functions",
  number: "Number functions",
  date: "Date functions",
  time: "Time functions",
  identifier: "Identifier functions",
};

export default function DynamicFunctionsHelper() {
  const [expandedCategory, setExpandedCategory] =
    useState<FunctionCategory | null>("string");
  const [copiedFunc, setCopiedFunc] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const tips = usePanelTips("functions");
  const location = useLocation();
  const { orgSlug, workspaceSlug } = resolveTutorialScope(location.pathname);
  const tutorialHref = tutorialLessonHref(
    orgSlug,
    workspaceSlug,
    "placeholders-functions",
  );

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(`{{${text}}}`);
    setCopiedFunc(text);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopiedFunc(null), 2000);
  };

  const normalizedQuery = searchTerm.trim().toLowerCase();
  const filteredFunctions = Object.entries(functions).reduce<
    Partial<Record<FunctionCategory, DynamicFunction[]>>
  >((acc, [category, funcs]) => {
    const nextFuncs = funcs.filter((func) => {
      if (!normalizedQuery) return true;
      return (
        func.name.toLowerCase().includes(normalizedQuery) ||
        func.syntax.toLowerCase().includes(normalizedQuery) ||
        func.description.toLowerCase().includes(normalizedQuery)
      );
    });

    if (nextFuncs.length > 0) {
      acc[category as FunctionCategory] = nextFuncs;
    }

    return acc;
  }, {});

  const visibleCategories = Object.entries(filteredFunctions) as [
    FunctionCategory,
    DynamicFunction[],
  ][];

  return (
    <div className="relative w-full h-full flex flex-col bg-surface-raised overflow-hidden">
      {/* Header — stays put; the function list below it is what scrolls */}
      <div className="shrink-0 space-y-2 border-b border-border bg-surface-overlay p-3">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles
                className="h-4 w-4 shrink-0 text-text-secondary"
                aria-hidden="true"
              />
              <h2 className="min-w-0 truncate text-heading font-semibold text-text-primary">
                Dynamic functions
              </h2>
            </div>
            <p className="mt-0.5 text-2xs text-text-secondary">
              Generate random data, dates, IDs on every run
            </p>
          </div>

          <PanelTipsButton
            isOpen={tips.isOpen}
            hasUnseen={tips.hasUnseen}
            onClick={tips.toggle}
            label="Dynamic function tips"
          />
        </div>
        <SearchInput
          value={searchTerm}
          onChange={setSearchTerm}
          placeholder="Search functions"
          aria-label="Search functions"
        />
      </div>

      {/* Scrollable content */}
      <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-3 space-y-2">
        {visibleCategories.map(([category, funcs]) => {
          const Icon = categoryIcons[category];
          const isOpen = expandedCategory === category;

          return (
            <div
              key={category}
              className="overflow-hidden rounded-(--aw-radius-md) bg-surface-overlay"
            >
              <button
                type="button"
                onClick={() => setExpandedCategory(isOpen ? null : category)}
                className="flex w-full cursor-pointer items-center gap-2 p-2 transition-colors hover:bg-surface-hover motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
                aria-expanded={isOpen}
                aria-label={`Toggle ${categoryTitles[category]}`}
              >
                <Icon
                  className="h-4 w-4 shrink-0 text-text-secondary"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate text-left text-body font-medium text-text-primary">
                  {categoryTitles[category]}
                </span>
                <Badge variant="secondary" size="xs">
                  {funcs.length}
                </Badge>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-text-muted transition-transform duration-200 motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>

              {isOpen && (
                <div className="divide-y divide-border border-t border-border">
                  {funcs.map((func) => (
                    <div
                      key={func.syntax}
                      className="p-2 transition-colors hover:bg-surface-hover motion-reduce:transition-none"
                    >
                      <div className="mb-1 flex items-start justify-between gap-2 min-w-0">
                        <code className="min-w-0 break-all font-mono text-xs font-semibold text-text-primary">
                          {func.syntax}
                        </code>
                        <Button
                          type="button"
                          onClick={() => copyToClipboard(func.example)}
                          size="xs"
                          variant="secondary"
                          className="shrink-0"
                          icon={
                            copiedFunc === func.example ? (
                              <CheckCircle className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )
                          }
                        >
                          {copiedFunc === func.example ? "Copied" : "Copy"}
                        </Button>
                      </div>

                      <p className="mb-1.5 text-2xs text-text-secondary">
                        {func.description}
                      </p>

                      <div className="mb-1.5 min-w-0 space-y-0.5 rounded-(--aw-radius-md) bg-well p-1.5 text-2xs shadow-inset">
                        <div className="min-w-0">
                          <span className="text-text-secondary">Example: </span>
                          <code className="break-all font-mono text-text-primary">
                            {`{{${func.example}}}`}
                          </code>
                        </div>
                        <div className="min-w-0">
                          <span className="text-text-secondary">Result: </span>
                          <code className="break-all font-mono text-text-primary">
                            {func.result}
                          </code>
                        </div>
                      </div>

                      {func.default !== "N/A" && (
                        <div className="flex min-w-0 items-start gap-1 text-2xs text-text-secondary">
                          <Info
                            className="mt-0.5 h-3 w-3 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="break-all">
                            Default: {func.default}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {visibleCategories.length === 0 && (
          <EmptyState
            title="No matching functions"
            description="Try a different search term"
            className="py-6"
          />
        )}
      </div>

      {/* Tips — on demand, so the function list keeps the full panel height */}
      <PanelTipsSheet
        isOpen={tips.isOpen}
        onClose={tips.close}
        title="Dynamic function tips"
      >
        <PanelTipsSection title="Where they work" icon={Sparkles}>
          <ul className="min-w-0 space-y-1.5">
            {[
              "Any field: URL, headers, body, assertions",
              "A fresh value is generated on every workflow run",
              "Workflow variables accept them too",
            ].map((tip) => (
              <li key={tip} className="flex items-start gap-1.5 min-w-0">
                <CheckCircle
                  className="w-3 h-3 shrink-0 mt-0.5 text-text-secondary"
                  aria-hidden="true"
                />
                <span className="wrap-break-word">{tip}</span>
              </li>
            ))}
            <li className="flex items-start gap-1.5 min-w-0">
              <CheckCircle
                className="w-3 h-3 shrink-0 mt-0.5 text-text-secondary"
                aria-hidden="true"
              />
              <span className="wrap-break-word">
                Combine with static text:{" "}
                <PanelTipsCode>{`user_{{randomNumber(4)}}@test.com`}</PanelTipsCode>
              </span>
            </li>
          </ul>
        </PanelTipsSection>

        <PanelTipsSection title="Date format codes" icon={Calendar}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 min-w-0">
            {[
              ["%Y", "Year (2025)"],
              ["%m", "Month (10)"],
              ["%d", "Day (30)"],
              ["%H", "Hour (14)"],
              ["%M", "Minute (30)"],
              ["%S", "Second (45)"],
            ].map(([code, meaning]) => (
              <div key={code} className="contents">
                <dt>
                  <PanelTipsCode>{code}</PanelTipsCode>
                </dt>
                <dd className="min-w-0 wrap-break-word">{meaning}</dd>
              </div>
            ))}
          </dl>
          <p className="wrap-break-word">
            Example: <PanelTipsCode>{`date("%d/%m/%Y")`}</PanelTipsCode> →
            30/10/2025
          </p>
        </PanelTipsSection>

        <PanelTipsSection title="In assertions" icon={CheckCircle}>
          <p className="wrap-break-word">
            Compare against a dynamic value:{" "}
            <PanelTipsCode>{`Expected: {{futureDate(1)}}`}</PanelTipsCode>
          </p>
        </PanelTipsSection>

        <PanelTipsSection title="Learn more" icon={BookOpen}>
          <p className="wrap-break-word">
            <Link
              to={tutorialHref}
              className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
            >
              Read the tutorial
            </Link>
          </p>
        </PanelTipsSection>
      </PanelTipsSheet>
    </div>
  );
}
