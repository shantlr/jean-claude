# Eurécia worked days

Work Activity → Eurécia → Calculate worked days → Copy total

Use the signed-in user's existing sheet list and inspection IPC. Read each
unique sheet overlapping January 1 through today in the desktop's local
calendar. Sum saved row fractions for dates in that period, including every
sheet status. A date with two half-day rows contributes one day.

The sheet picker owns the report state. Calculate refreshes the source list,
then reads sheets sequentially. A failed read ends the calculation and exposes
the error for retry. No partial total is shown. Leaving the picker stops further
reads after the current request settles. Copy writes the numeric total to the
clipboard and reports failures.

The feature needs no schema, IPC, dependency, or Eurécia write changes. Reuse
the existing Browse and sheet parsers. Follow Browse pagination through the
last page before publishing the sheet list. Coverage depends on the filters
Eurécia applies in Browse. Verify against the signed-in account's annual list,
including a sheet spanning January 1, then verify copying and refresh.
