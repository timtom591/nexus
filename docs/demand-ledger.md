# Demand ledger

Code progress is not demand progress. Fill this in every week. The decision on 7 Dec 2026 comes from these numbers, not from the version number.

Kill rule: about 20 paying users, or about 100 repeat users, by 7 Dec 2026.

| Week starting | DMs sent | Replies | Tried it | Paid or pre-committed | Repeat users | Spend so far | Notes |
|---|---|---|---|---|---|---|---|
| 10 Nov | 0 | 0 | 0 | 0 | 0 | £0 | |
| 17 Nov | | | | | | | |
| 24 Nov | | | | | | | |
| 1 Dec | | | | | | | |

## Filling in "Repeat users" once the site is online

Set `STATS_TOKEN` on the host (see `.env.example`), then once a week run:

```
curl -H "Authorization: Bearer YOUR_STATS_TOKEN" https://YOUR-SITE/api/stats
```

**Warning: the free hosting plan sleeps when idle, and every sleep or restart sets the totals back to zero.** On the free plan, read `/api/stats` at least daily, add the figures up yourself, and check the `since` field each time. A plan that stays awake makes the weekly reading enough.

Copy `repeatVisits` into the "Repeat users" column, and add it to last week's figure if the server restarted in between (the `since` field shows when the count started). It is a rough count: it only sees people who scored a second answer in the same visit. People who come back on another day are not linked, on purpose, so the true number is likely higher. Before the site is online, count repeat users by hand from the pilot tracker instead.

## Questions the first real testers must answer

- Did the report feel fair and useful, or did the score feel arbitrary?
- Did you want to retry the same question?
- Would you pay £15 for the application season? If not, what would change your mind?
- Which question were you actually asked, and for which type of firm?
