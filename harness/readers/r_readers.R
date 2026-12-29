# R9 harness: the R readers, each with its default settings (protocol.md, "Readers").
#
#   Rscript harness/readers/r_readers.R <corpus_dir> <out.jsonl> [reader ...]
#
# Same output as python_readers.py: one JSON line per file x reader, cells as [kind, text].
# - readr: readr::read_csv(path). show_col_types = FALSE and progress = FALSE only silence messages;
#   they change nothing about how the file is read.
# - base-read-csv: utils::read.csv(path), every argument at its default.
suppressPackageStartupMessages({
  library(jsonlite)
})

args <- commandArgs(trailingOnly = TRUE)
corpus <- args[[1]]
out <- args[[2]]
readers <- if (length(args) > 2) args[3:length(args)] else c("readr", "base-read-csv")

cell_kind <- function(col) {
  if (inherits(col, "Date")) return("date")
  if (inherits(col, "POSIXt")) return("datetime")
  if (inherits(col, "hms")) return("str")
  if (is.logical(col)) return("bool")
  if (is.integer(col)) return("int")
  if (is.double(col)) return("float")
  "str"
}

cell_text <- function(col) {
  if (inherits(col, "Date")) return(format(col, "%Y-%m-%d"))
  if (inherits(col, "POSIXt")) return(format(col, "%Y-%m-%dT%H:%M:%S", tz = "UTC"))
  if (is.logical(col)) return(ifelse(col, "true", "false"))
  if (is.double(col)) return(format(col, digits = 15, scientific = FALSE, trim = TRUE))
  as.character(col)
}

# Text as valid UTF-8 for the JSON line: a byte that isn't valid UTF-8 (a Windows-1252 file read as
# UTF-8) becomes U+FFFD, as a WHATWG decoder would show it. The reader's own value is unchanged.
utf8 <- function(x) {
  x <- enc2utf8(as.character(x))
  bad <- !is.na(x) & !validUTF8(x)
  if (any(bad)) x[bad] <- iconv(x[bad], from = "UTF-8", to = "UTF-8", sub = "\uFFFD")
  x
}

frame_rows <- function(df) {
  n <- nrow(df)
  cols <- lapply(df, function(col) {
    k <- cell_kind(col)
    t <- utf8(cell_text(col))
    lapply(seq_len(n), function(i) if (is.na(col[[i]])) list("null", "") else list(k, t[[i]]))
  })
  lapply(seq_len(n), function(i) unname(lapply(cols, function(cl) cl[[i]])))
}

read_one <- function(reader, path) {
  # suppressMessages only silences readr's notes about renamed columns; nothing about the read changes.
  df <- suppressMessages(switch(reader,
    "readr" = readr::read_csv(path, show_col_types = FALSE, progress = FALSE),
    "base-read-csv" = utils::read.csv(path)
  ))
  list(header = lapply(utf8(names(df)), function(h) list("str", h)), rows = frame_rows(as.data.frame(df)))
}

cases <- fromJSON(file.path(corpus, "manifest.json"), simplifyVector = FALSE)$cases
con <- file(out, open = "w", encoding = "UTF-8")
for (c in cases) {
  path <- file.path(corpus, c$file)
  for (r in readers) {
    # A warning doesn't stop a read (it isn't an error), so it is muffled and the result kept.
    res <- tryCatch(
      withCallingHandlers(read_one(r, path), warning = function(w) invokeRestart("muffleWarning")),
      error = function(e) e
    )
    rec <- if (inherits(res, "error")) {
      list(case = c$id, reader = r, parsed = FALSE, error = paste0("R:", class(res)[[1]]), header = list(), rows = list(), detected = setNames(list(), character(0)))
    } else {
      list(case = c$id, reader = r, parsed = TRUE, error = "", header = res$header, rows = res$rows, detected = setNames(list(), character(0)))
    }
    writeLines(toJSON(rec, auto_unbox = TRUE, null = "null"), con, useBytes = TRUE)
  }
}
close(con)
