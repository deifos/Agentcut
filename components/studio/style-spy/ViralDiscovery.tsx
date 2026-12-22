"use client";

import { MonidMark } from "./MonidMark";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  Eye,
  Heart,
  Loader2,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Unlink,
  Users,
  VideoOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import {
  formatCompactCount,
  formatDurationSeconds,
  formatPostedDate,
  parseCompactCount,
  SORT_LABELS,
  TIME_WINDOW_LABELS,
  type MonidAuthStatus,
  type ViralPostedWithin,
  type ViralSearchResult,
  type ViralSortBy,
  type ViralVideoItem,
} from "@/lib/studio/style-spy";

export interface ViralSearchState {
  manualFilters?: boolean;
  query: string;
  sortBy: ViralSortBy;
  postedWithin: ViralPostedWithin;
  minViewsText: string;
  maxFollowersText: string;
  searching: boolean;
  error: string;
  errorCode: string;
  result: ViralSearchResult | null;
}

export function ViralDiscovery({
  auth,
  authLoading,
  connectingAction,
  authorizeUrl,
  disconnecting,
  searchState,
  disabled,
  running,
  onSearchStateChange,
  onConnect,
  onCancelConnect,
  onDisconnect,
  onSearch,
  onCancelSearch,
  onBroadenSearch,
  onSelectPreview,
  onMakeMyVersion,
}: {
  auth: MonidAuthStatus | null;
  authLoading: boolean;
  connectingAction: boolean;
  authorizeUrl: string | null;
  disconnecting: boolean;
  searchState: ViralSearchState;
  disabled: boolean;
  running: boolean;
  onSearchStateChange(patch: Partial<ViralSearchState>): void;
  onConnect(): void;
  onCancelConnect(): void;
  onDisconnect(): void;
  onSearch(): void;
  onCancelSearch(): void;
  onBroadenSearch?(): void;
  onSelectPreview(video: ViralVideoItem): void;
  onMakeMyVersion(video: ViralVideoItem): void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterError, setFilterError] = useState("");

  if (authLoading && !auth) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
        <Loader2 className="size-5 animate-spin text-brand" />
        <span>Checking Monid connection…</span>
      </div>
    );
  }

  const connected = Boolean(auth?.connected);
  const connecting = Boolean(auth?.connecting || connectingAction);
  const reconnectRequired = Boolean(auth?.reconnectRequired);

  if (!connected) {
    return (
      <ScrollArea className="flex min-h-0 flex-col flex-1 justify-center" viewportClassName="min-h-0 overscroll-contain [&>div]:!block">
        <div className="flex flex-col items-center px-4 py-8 text-center">
          <div className="flex max-w-md flex-col items-center gap-3 rounded-xl border bg-muted/20 p-6">
            <div className="flex size-10 items-center justify-center rounded-full bg-brand/15 text-brand">
              <MonidMark className="size-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold">
                {reconnectRequired ? "Reconnect Monid" : "Discover viral TikTok videos"}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {reconnectRequired
                  ? "Your Monid session expired or was revoked. Reconnect your Monid account to keep searching TikTok videos."
                  : "Connect Monid to search public TikTok videos, preview them right here, and adapt their hook, narrative structure, and editing style for your own video."}
              </p>
            </div>

            {auth?.lastError && (
              <p role="alert" className="w-full rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {auth.lastError}
              </p>
            )}

            {connecting ? (
              <div className="flex w-full flex-col items-center gap-2 pt-1">
                <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-brand" />
                  <span>Waiting for you to finish signing in to Monid in your browser…</span>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {authorizeUrl ? (
                    <Button type="button" size="sm" asChild>
                      <a href={authorizeUrl} target="_blank" rel="noopener noreferrer">
                        Open Monid sign-in
                        <ExternalLink className="size-3.5" />
                      </a>
                    </Button>
                  ) : (
                    <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onConnect}>
                      Open sign-in again
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" onClick={onCancelConnect}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                disabled={disabled}
                onClick={onConnect}
                className="mt-1 w-full sm:w-auto"
              >
                <MonidMark />
                {reconnectRequired ? "Reconnect Monid" : "Connect Monid"}
              </Button>
            )}

            <div className="space-y-1 pt-2 text-[11px] text-muted-foreground">
              <p>
                A Monid account is required. Free discovery endpoints are used exclusively and have hourly and daily usage limits.
              </p>
              <p>
                New to Monid?{" "}
                <a
                  href={auth?.signupUrl || "https://app.monid.ai/?aid=6SFIUG4I"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-2 hover:text-brand"
                >
                  Create a Monid account
                  <ExternalLink className="size-3" />
                </a>
              </p>
            </div>
          </div>
        </div>
      </ScrollArea>
    );
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    setFilterError("");
    if (!searchState.query.trim()) {
      setFilterError("Enter a topic or keyword to search.");
      return;
    }
    const minViews = parseCompactCount(searchState.minViewsText);
    if (searchState.manualFilters && minViews.error) {
      setFilterError(`Minimum views: ${minViews.error}`);
      return;
    }
    const maxFollowers = parseCompactCount(searchState.maxFollowersText);
    if (searchState.manualFilters && maxFollowers.error) {
      setFilterError(`Max followers: ${maxFollowers.error}`);
      return;
    }
    onSearch();
  }

  const { result } = searchState;
  const activeSort = result?.filters.sortBy ?? searchState.sortBy;
  const activeWindow = result?.filters.postedWithin ?? searchState.postedWithin;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      {/* Connected bar + Search & Filters */}
      <div className="flex shrink-0 flex-col gap-2.5 border-b pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-0.5 font-medium text-foreground">
              <span className="size-2 rounded-full bg-emerald-500" />
              <MonidMark className="size-3.5" /><span className="font-semibold tracking-tight">Monid</span> connected
              {auth?.workspaceLabel ? (
                <span className="text-muted-foreground">· {auth.workspaceLabel}</span>
              ) : null}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            disabled={disabled || disconnecting}
            onClick={onDisconnect}
          >
            {disconnecting ? <Loader2 className="size-3.5 animate-spin" /> : <Unlink className="size-3.5" />}
            Disconnect
          </Button>
        </div>

        <form onSubmit={submitSearch} className="flex flex-col gap-2">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search TikTok topic"
                placeholder="Find kitchen makeover videos with over 100K views by creators with under 50K followers"
                maxLength={2000}
                value={searchState.query}
                disabled={disabled || searchState.searching}
                onChange={(e) => onSearchStateChange({ query: e.target.value })}
                className="pl-8"
              />
            </div>
            {searchState.searching ? (
              <Button type="button" variant="outline" onClick={onCancelSearch}>
                <Loader2 className="size-4 animate-spin" />
                Cancel search
              </Button>
            ) : (
              <Button type="submit" disabled={disabled || running || !searchState.query.trim()}>
                Search
              </Button>
            )}
          </div>

          <p className="text-xs text-muted-foreground">Your agent turns your prompt into a search. No minimum views or follower limits unless you ask for them.</p>
          <Collapsible open={filtersOpen} onOpenChange={setFiltersOpen}>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-8 gap-2 px-3 text-xs">
                <SlidersHorizontal className="size-3.5" />
                {filtersOpen ? "Hide" : "Show"} optional filters
                {searchState.manualFilters && <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">Overrides on</Badge>}
                <ChevronDown className={`size-3.5 transition-transform ${filtersOpen ? "rotate-180" : ""}`} />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-2 pt-2">
              <Label className="leading-normal select-auto font-normal flex items-center gap-2 text-xs"><Switch checked={Boolean(searchState.manualFilters)} disabled={searchState.searching} onCheckedChange={(manualFilters) => onSearchStateChange({ manualFilters })} />Override the agent filters</Label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Label className="leading-normal select-auto font-normal items-stretch flex flex-col gap-1 text-[11px] text-muted-foreground">
              <span>Sort by</span>
              <ChoiceSelect
                aria-label="Sort by"
                className="h-8 rounded-md border bg-background px-2 text-xs text-foreground"
                value={searchState.sortBy}
                disabled={disabled || searchState.searching || !searchState.manualFilters}
                onValueChange={(value) => onSearchStateChange({ sortBy: value as ViralSortBy })}
              >
                {(Object.entries(SORT_LABELS) as [ViralSortBy, string][]).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </ChoiceSelect>
            </Label>

            <Label className="leading-normal select-auto font-normal items-stretch flex flex-col gap-1 text-[11px] text-muted-foreground">
              <span>Time window</span>
              <ChoiceSelect
                aria-label="Time window"
                className="h-8 rounded-md border bg-background px-2 text-xs text-foreground"
                value={searchState.postedWithin}
                disabled={disabled || searchState.searching || !searchState.manualFilters}
                onValueChange={(value) =>
                  onSearchStateChange({ postedWithin: value as ViralPostedWithin })
                }
              >
                {(Object.entries(TIME_WINDOW_LABELS) as [ViralPostedWithin, string][]).map(
                  ([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ),
                )}
              </ChoiceSelect>
            </Label>

            <Label className="leading-normal select-auto font-normal items-stretch flex flex-col gap-1 text-[11px] text-muted-foreground">
              <span>Min views (optional)</span>
              <Input
                aria-label="Minimum views"
                placeholder="No minimum"
                value={searchState.minViewsText}
                disabled={disabled || searchState.searching || !searchState.manualFilters}
                onChange={(e) => {
                  setFilterError("");
                  onSearchStateChange({ minViewsText: e.target.value });
                }}
                className="h-8 text-xs"
              />
            </Label>

            <Label className="leading-normal select-auto font-normal items-stretch flex flex-col gap-1 text-[11px] text-muted-foreground">
              <span>Max current followers</span>
              <Input
                aria-label="Maximum creator followers"
                placeholder="No maximum"
                value={searchState.maxFollowersText}
                disabled={disabled || searchState.searching || !searchState.manualFilters}
                onChange={(e) => {
                  setFilterError("");
                  onSearchStateChange({ maxFollowersText: e.target.value });
                }}
                className="h-8 text-xs"
              />
            </Label>
          </div>
            </CollapsibleContent>
          </Collapsible>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span>
            {result ? <>Search: “{result.query}” · </> : null}
            {SORT_LABELS[activeSort]} ·{" "}
            {activeWindow === "any"
              ? "All time (not limited to recent trends)"
              : TIME_WINDOW_LABELS[activeWindow]}
            . Filters apply to up to 20 returned candidates.
            {result?.filters.minViews != null ? ` Minimum views: ${formatCompactCount(result.filters.minViews)}.` : ""}
            {result?.filters.maxFollowers != null ? ` Maximum followers: ${formatCompactCount(result.filters.maxFollowers)}.` : ""}
          </span>
          {result && !searchState.searching ? (
            <span className="font-medium text-foreground">
              Showing {result.matchedCount} of {result.fetchedCandidates} candidate
              {result.fetchedCandidates === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>

        {filterError && (
          <p role="alert" className="text-xs text-destructive">
            {filterError}
          </p>
        )}
      </div>

      {/* Scrollable Results Area */}
      <ScrollArea key={searchState.searching ? "loading" : result?.searchedAt ?? "empty"} className="min-h-0 flex-1" viewportClassName="pr-3">
        {searchState.error && (
          <div
            role="alert"
            className="mb-3 flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs"
          >
            <p className="text-destructive">{searchState.error}</p>
            <div className="flex flex-wrap gap-2">
              {searchState.errorCode === "reconnect_required" ? (
                <Button type="button" size="sm" onClick={onConnect}>
                  Reconnect Monid
                </Button>
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={onSearch}>
                  <RefreshCw className="size-3.5" />
                  Try again
                </Button>
              )}
            </div>
          </div>
        )}

        {result && result.warnings.length > 0 && !searchState.searching && (
          <div
            role="status"
            className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-foreground"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <div className="space-y-0.5">
              {result.warnings.map((warning, i) => (
                <p key={i}>{warning}</p>
              ))}
            </div>
          </div>
        )}

        {searchState.searching && <div role="status" aria-live="polite" className="mb-3 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin" />Preparing your search and fetching videos…</div>}
        {searchState.searching ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-lg border p-2">
                <Skeleton className="aspect-[9/14] w-full rounded-md" />
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-7 w-full" />
              </div>
            ))}
          </div>
        ) : !result ? (
          <div className="flex flex-col items-center justify-center gap-2 py-14 text-center text-xs text-muted-foreground">
            <Search className="size-6 opacity-50" />
            <p className="font-medium text-foreground">Search a topic to browse TikTok videos</p>
            <p className="max-w-sm">
              Try a niche, product, or format like &ldquo;Dubai chocolate&rdquo;, then optionally filter by minimum views or maximum current creator followers.
            </p>
          </div>
        ) : result.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-14 text-center text-xs text-muted-foreground">
            <VideoOff className="size-6 opacity-50" />
            <p className="font-medium text-foreground">
              {result.fetchedCandidates === 0
                ? `No TikTok videos returned for "${result.query}".`
                : `None of the ${result.fetchedCandidates} returned candidates matched your filters.`}
            </p>
            <p className="max-w-sm">
              {result.fetchedCandidates > 0 ? `${result.afterViewsFilter} of ${result.fetchedCandidates} passed the views filter; ${result.matchedCount} passed the follower filter. ${result.excludedUnknownFollowers} were excluded because follower counts were unavailable.` : "Try a shorter topic or wider time window."}
            </p>
            {onBroadenSearch && <Button variant="outline" size="sm" onClick={onBroadenSearch} disabled={disabled || running}>Search this topic without filters</Button>}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 pb-2 sm:grid-cols-2 lg:grid-cols-4">
            {result.items.map((video) => (
              <ViralVideoCard
                key={video.id}
                video={video}
                disabled={disabled}
                running={running}
                onPreview={() => onSelectPreview(video)}
                onMakeMyVersion={() => onMakeMyVersion(video)}
              />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

function ViralVideoCard({
  video,
  disabled,
  running,
  onPreview,
  onMakeMyVersion,
}: {
  video: ViralVideoItem;
  disabled: boolean;
  running: boolean;
  onPreview(): void;
  onMakeMyVersion(): void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const duration = formatDurationSeconds(video.durationSeconds);
  const posted = formatPostedDate(video.postedAt);

  return (
    <article className="flex flex-col overflow-hidden rounded-lg border bg-card transition-colors hover:border-brand/50">
      <Button variant="plain"
        type="button"
        onClick={onPreview}
        aria-label={`Preview video by ${video.authorHandle ? `@${video.authorHandle}` : "creator"}`}
        className="group relative aspect-[9/14] w-full overflow-hidden bg-muted text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        {video.thumbnailUrl && !imgFailed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={video.thumbnailUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-muted px-3 text-center text-[11px] text-muted-foreground">
            <VideoOff className="size-5 opacity-60" />
            <span>Preview unavailable</span>
          </div>
        )}

        <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/30">
          <span className="flex size-9 items-center justify-center rounded-full bg-black/70 text-white opacity-90 shadow transition-transform group-hover:scale-105">
            <Play className="ml-0.5 size-4 fill-current" />
          </span>
        </div>

        {duration ? (
          <span className="absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {duration}
          </span>
        ) : null}
      </Button>

      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <div className="flex items-center justify-between gap-1.5 text-xs">
          <span className="truncate font-semibold text-foreground">
            {video.authorHandle ? `@${video.authorHandle}` : "Unknown creator"}
          </span>
          {video.currentFollowers !== null ? (
            <Badge variant="secondary" className="shrink-0 gap-1 px-1.5 py-0 text-[10px]" title="Current creator followers">
              <Users className="size-2.5" />
              {formatCompactCount(video.currentFollowers)}
            </Badge>
          ) : null}
        </div>

        <p className="line-clamp-2 min-h-[2rem] text-[11px] leading-snug text-muted-foreground">
          {video.caption || "No caption"}
        </p>

        <div className="mt-auto flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-1 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Eye className="size-3" />
            {formatCompactCount(video.views)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Heart className="size-3" />
            {formatCompactCount(video.likes)}
          </span>
          {posted ? <span className="ml-auto text-[10px]">{posted}</span> : null}
        </div>

        <div className="mt-1 flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            className="h-7 flex-1 text-xs"
            disabled={disabled || running}
            onClick={onMakeMyVersion}
          >
            <Sparkles className="size-3" />
            Make my version
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-7 shrink-0"
            asChild
            title="Open on TikTok"
          >
            <a
              href={video.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${video.authorHandle ? `@${video.authorHandle}` : "video"} on TikTok`}
            >
              <ExternalLink className="size-3.5" />
            </a>
          </Button>
        </div>
      </div>
    </article>
  );
}
