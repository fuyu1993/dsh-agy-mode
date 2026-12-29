    import { h, useState } from './ui.js'

    /**
     * Split one GFM table row on unescaped pipes.
     *
     * The caller trims one optional outer pipe; `\|` survives as a literal
     * pipe inside a cell.
     */
    function mdSplitTableRow(line) {
      let trimmed = String(line ?? '').trim()
      if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
      if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
      const cells = []
      let cell = ''
      for (let i = 0; i < trimmed.length; i += 1) {
        const ch = trimmed[i]
        if (ch === '\\' && trimmed[i + 1] === '|') {
          cell += '|'
          i += 1
          continue
        }
        if (ch === '|') {
          cells.push(cell.trim())
          cell = ''
          continue
        }
        cell += ch
      }
      cells.push(cell.trim())
      return cells
    }

    /** Column count of leading whitespace, with tabs expanded to four columns. */
    function mdLeadingSpaces(line) {
      const match = /^[ \t]*/.exec(String(line ?? ''))
      return match === null ? 0 : match[0].replace(/\t/g, '    ').length
    }

    /** Match an unordered or ordered list marker at the start of one line. */
    function mdMatchList(line) {
      const leading = /^[ \t]*/.exec(String(line ?? ''))?.[0] ?? ''
      const rest = String(line ?? '').slice(leading.length)
      const marker = /^([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/.exec(rest)
      if (marker === null) return undefined
      const ordered = /^\d/.test(marker[1])
      const indent = leading.replace(/\t/g, '    ').length
      const gap = marker[2].replace(/\t/g, '    ').length
      return {
        indent,
        ordered,
        start: ordered ? Number.parseInt(marker[1], 10) : 1,
        content: marker[3],
        contentIndent: indent + marker[1].length + gap,
      }
    }

    /** Parse a `file:///path#L10-L20` link into an opener target. */
    function mdParseFileHref(href) {
      if (typeof href !== 'string' || !/^file:\/\//i.test(href.trim())) return undefined
      try {
        const url = new URL(href.trim())
        let file = decodeURIComponent(url.pathname)
        if (/^\/[A-Za-z]:/.test(file)) file = file.slice(1)
        if (file.length === 0) return undefined
        const lines = /^#L(\d+)(?:-L?(\d+))?$/i.exec(url.hash)
        return { file, line: lines === null ? undefined : Number(lines[1]) }
      } catch {
        return undefined
      }
    }

    /**
     * Build a safe inline link.
     *
     * Only http(s), mailto and file links become interactive; other schemes
     * (notably javascript:) keep their label as plain inline content. File
     * links call the host's opener when one is available.
     */
    function mdLinkNode(href, labelNodes, options, key) {
      const raw = String(href ?? '').trim()
      if (raw.length === 0) return undefined
      const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(raw)
      const scheme = schemeMatch === null ? '' : schemeMatch[1].toLowerCase()
      if (scheme === 'file') {
        const target = mdParseFileHref(raw)
        if (target !== undefined) {
          if (typeof options.openFile === 'function') {
            return h('button', {
              type: 'button',
              className: 'agy-md-link agy-md-file-link',
              key,
              title: options.openTitle === undefined ? target.file : `${options.openTitle} · ${target.file}`,
              onClick: () => options.openFile(target.file, target.line),
            }, labelNodes)
          }
          return h('span', { className: 'agy-md-link agy-md-link-plain', key, title: raw }, labelNodes)
        }
        return h('span', { className: 'agy-md-link agy-md-link-plain', key, title: raw }, labelNodes)
      }
      if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
        return h('a', {
          className: 'agy-md-link',
          key,
          href: raw,
          ...scheme === 'mailto' ? {} : { target: '_blank', rel: 'noopener noreferrer' },
        }, labelNodes)
      }
      return h('span', { className: 'agy-md-link agy-md-link-plain', key, title: raw }, labelNodes)
    }

    /** Parse inline markdown into React nodes; raw HTML is always plain text. */
    function mdInline(text, options = {}, keyPrefix = 'i') {
      const input = String(text ?? '')
      const nodes = []
      let buffer = ''
      const keyAt = () => `${keyPrefix}${nodes.length}`
      const flush = () => {
        if (buffer.length > 0) {
          nodes.push(buffer)
          buffer = ''
        }
      }
      const push = (node) => {
        flush()
        nodes.push(node)
      }
      let i = 0
      while (i < input.length) {
        const ch = input[i]
        if (ch === '\\' && i + 1 < input.length && /[\\`*_{}\[\]()#+\-.!|~>]/.test(input[i + 1])) {
          buffer += input[i + 1]
          i += 2
          continue
        }
        if (ch === '`') {
          let ticks = 1
          while (input[i + ticks] === '`') ticks += 1
          const fence = '`'.repeat(ticks)
          const end = input.indexOf(fence, i + ticks)
          if (end > i) {
            let code = input.slice(i + ticks, end)
            if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
              code = code.slice(1, -1)
            }
            push(h('code', { className: 'agy-md-code-inline', key: keyAt() }, code))
            i = end + ticks
            continue
          }
        }
        if (ch === '[' && options.links !== false) {
          const close = input.indexOf(']', i + 1)
          if (close > i + 1 && input[close + 1] === '(') {
            let depth = 1
            let j = close + 2
            let endDest = -1
            while (j < input.length) {
              if (input[j] === '\\' && j + 1 < input.length) {
                j += 2
                continue
              }
              if (input[j] === '(') depth += 1
              else if (input[j] === ')') {
                depth -= 1
                if (depth === 0) {
                  endDest = j
                  break
                }
              }
              j += 1
            }
            if (endDest > 0) {
              const labelText = input.slice(i + 1, close)
              let target = input.slice(close + 2, endDest).trim()
              const titled = /^(\S+)\s+(?:"[^"]*"|'[^']*')$/.exec(target)
              if (titled !== null) target = titled[1]
              if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
              const labelNodes = mdInline(labelText, { ...options, links: false }, `${keyPrefix}l`)
              const link = mdLinkNode(target, labelNodes.length > 0 ? labelNodes : [labelText], options, keyAt())
              if (link !== undefined) {
                push(link)
                i = endDest + 1
                continue
              }
            }
          }
        }
        if (ch === '*' || ch === '_' || ch === '~') {
          const isDouble = input[i + 1] === ch
          const paired = ch !== '~' || isDouble
          const markerLen = isDouble ? 2 : 1
          const marker = ch.repeat(markerLen)
          const after = input[i + markerLen] ?? ''
          const prev = i > 0 ? input[i - 1] : ''
          const openBoundary = ch !== '_' || !/[A-Za-z0-9]/.test(prev)
          if (paired && after.length > 0 && !/\s/.test(after) && openBoundary) {
            let search = i + markerLen
            let end = -1
            while (search < input.length) {
              const found = input.indexOf(marker, search)
              if (found < 0) break
              const beforeClose = input[found - 1] ?? ''
              const afterClose = input[found + markerLen] ?? ''
              const closeBoundary = ch !== '_' || !/[A-Za-z0-9]/.test(afterClose)
              if (!/\s/.test(beforeClose) && closeBoundary && (markerLen === 2 || found > i + 1)) {
                end = found
                break
              }
              search = found + 1
            }
            if (end > i + markerLen) {
              const child = mdInline(input.slice(i + markerLen, end), options, `${keyPrefix}e`)
              const tag = ch === '~' ? 'del' : (markerLen === 2 ? 'strong' : 'em')
              push(h(tag, { className: `agy-md-${tag}`, key: keyAt() }, child))
              i = end + markerLen
              continue
            }
          }
          if (isDouble) {
            buffer += marker
            i += 2
            continue
          }
          buffer += ch
          i += 1
          continue
        }
        if (ch === '<') {
          const end = input.indexOf('>', i + 1)
          if (end > i + 1) {
            const raw = input.slice(i + 1, end)
            if (/^(https?:\/\/|mailto:)/i.test(raw)) {
              push(h('a', {
                className: 'agy-md-link',
                key: keyAt(),
                href: raw,
                ...raw.toLowerCase().startsWith('mailto:') ? {} : { target: '_blank', rel: 'noopener noreferrer' },
              }, raw))
              i = end + 1
              continue
            }
          }
        }
        if (ch === '\n') {
          push(h('br', { key: keyAt() }))
          i += 1
          continue
        }
        buffer += ch
        i += 1
      }
      flush()
      return nodes
    }

    /** Parse a GFM table delimiter row into per-column alignments. */
    function mdTableAlignments(line) {
      if (typeof line !== 'string' || !line.includes('-') || !line.includes('|')) return undefined
      const cells = mdSplitTableRow(line)
      if (cells.length === 0 || !cells.every(cell => /^:?-{3,}:?$/.test(cell))) return undefined
      return cells.map(cell => (
        cell.startsWith(':') && cell.endsWith(':')
          ? 'center'
          : cell.endsWith(':')
            ? 'right'
            : cell.startsWith(':')
              ? 'left'
              : undefined
      ))
    }

    /** Whether a line begins a non-paragraph markdown block. */
    function mdStartsBlock(line, next) {
      if (String(line ?? '').trim() === '') return true
      if (/^ {0,3}(`{3,}|~{3,})/.test(line)) return true
      if (/^ {0,3}#{1,6}[ \t]+/.test(line)) return true
      if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) return true
      if (/^ {0,3}>/.test(line)) return true
      if (mdMatchList(line) !== undefined) return true
      if (line.includes('|') && next !== undefined && mdTableAlignments(next) !== undefined) return true
      return false
    }

    /** Parse a contiguous markdown list, recursively handling nested indentation. */
    function mdParseList(lines, start, options, keyPrefix) {
      const first = mdMatchList(lines[start])
      const ordered = first.ordered
      const baseIndent = first.indent
      const items = []
      let i = start
      let current
      const startItem = (match) => {
        let content = match.content
        let task
        const taskMatch = /^\[([ xX])\][ \t]+(.*)$/.exec(content)
        if (taskMatch !== null) {
          task = taskMatch[1].toLowerCase() === 'x'
          content = `${task ? '☑' : '☐'} ${taskMatch[2]}`
        }
        current = { lines: [content], task, contentIndent: match.contentIndent }
        items.push(current)
      }
      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') {
          let j = i + 1
          while (j < lines.length && lines[j].trim() === '') j += 1
          if (j >= lines.length) {
            i = j
            break
          }
          const next = mdMatchList(lines[j])
          const nextIndent = mdLeadingSpaces(lines[j])
          const continuesSibling = next !== undefined && next.indent === baseIndent && next.ordered === ordered
          if (continuesSibling || nextIndent > baseIndent) {
            if (current !== undefined) current.lines.push('')
            i = j
            continue
          }
          break
        }
        const match = mdMatchList(line)
        if (match !== undefined && match.indent <= baseIndent) {
          if (match.indent < baseIndent || match.ordered !== ordered) break
          startItem(match)
          i += 1
          continue
        }
        if (current === undefined) break
        if (mdLeadingSpaces(line) <= baseIndent && mdStartsBlock(line, lines[i + 1])) break
        const rawLeading = /^[ \t]*/.exec(line)?.[0].length ?? 0
        current.lines.push(line.slice(Math.min(rawLeading, current.contentIndent)))
        i += 1
      }
      const tag = ordered ? 'ol' : 'ul'
      const props = { className: 'agy-md-list', key: `${keyPrefix}list` }
      if (ordered && first.start !== 1) props.start = first.start
      const children = items.map((item, index) => h('li', {
        className: item.task === undefined ? 'agy-md-li' : 'agy-md-li agy-md-li-task',
        'data-task': item.task === undefined ? undefined : item.task ? 'true' : 'false',
        key: `${keyPrefix}li${index}`,
      }, renderMarkdownBlocks(item.lines, options, `${keyPrefix}li${index}-`)))
      return { node: h(tag, props, children), next: i }
    }

    /** Parse a markdown document into an array of React elements. */
    function renderMarkdownBlocks(linesOrText, options = {}, keyPrefix = 'b') {
      const lines = Array.isArray(linesOrText)
        ? linesOrText
        : String(linesOrText ?? '').replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') {
          i += 1
          continue
        }
        const key = `${keyPrefix}${blocks.length}`
        const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`~]*)[ \t]*$/.exec(line)
        if (fence !== null) {
          const marker = fence[1]
          const close = marker[0] === '`'
            ? new RegExp(`^ {0,3}\`{${marker.length},}[ \\t]*$`)
            : new RegExp(`^ {0,3}~{${marker.length},}[ \\t]*$`)
          const code = []
          i += 1
          while (i < lines.length && !close.test(lines[i])) {
            code.push(lines[i])
            i += 1
          }
          if (i < lines.length) i += 1
          const lang = fence[2]
          blocks.push(h('div', {
            className: 'agy-md-code',
            key,
            ...lang.length > 0 ? { 'data-lang': lang } : {},
          }, [
            lang.length === 0 ? null : h('div', { className: 'agy-md-code-lang', key: 'lang' }, lang),
            h('pre', { className: 'agy-md-pre', key: 'pre' },
              h('code', { className: 'agy-md-codeblock', key: 'code' }, code.join('\n'))),
          ]))
          continue
        }
        const heading = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line)
        if (heading !== null) {
          const level = heading[1].length
          blocks.push(h(`h${level}`, {
            className: `agy-md-h agy-md-h${level}`,
            key,
          }, mdInline(heading[2], options, `${key}h`)))
          i += 1
          continue
        }
        if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) {
          blocks.push(h('hr', { className: 'agy-md-hr', key }))
          i += 1
          continue
        }
        if (/^ {0,3}>/.test(line)) {
          const quoted = []
          while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
            quoted.push(lines[i].replace(/^ {0,3}>[ \t]?/, ''))
            i += 1
          }
          blocks.push(h('blockquote', { className: 'agy-md-quote', key },
            renderMarkdownBlocks(quoted, options, `${key}q`)))
          continue
        }
        const alignments = i + 1 < lines.length && line.includes('|')
          ? mdTableAlignments(lines[i + 1])
          : undefined
        const headerCells = alignments === undefined ? undefined : mdSplitTableRow(line)
        if (alignments !== undefined && headerCells !== undefined && headerCells.length === alignments.length) {
          i += 2
          const rows = []
          while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
            rows.push(mdSplitTableRow(lines[i]))
            i += 1
          }
          const cellStyle = column => alignments[column] === undefined ? undefined : { textAlign: alignments[column] }
          blocks.push(h('div', { className: 'agy-md-table-wrap', key },
            h('table', { className: 'agy-md-table' }, [
              h('thead', { key: 'head' },
                h('tr', { key: 'row' }, headerCells.map((cell, column) => h('th', {
                  key: `h${column}`,
                  style: cellStyle(column),
                }, mdInline(cell, options, `${key}th${column}`))))),
              h('tbody', { key: 'body' }, rows.map((cells, rowIndex) => h('tr', { key: `r${rowIndex}` },
                headerCells.map((_, column) => h('td', {
                  key: `c${column}`,
                  style: cellStyle(column),
                }, mdInline(cells[column] ?? '', options, `${key}td${rowIndex}-${column}`)))))),
            ])))
          continue
        }
        const list = mdMatchList(line)
        if (list !== undefined) {
          const parsed = mdParseList(lines, i, options, `${key}-`)
          blocks.push(parsed.node)
          i = parsed.next
          continue
        }
        const paragraph = []
        while (i < lines.length && lines[i].trim() !== ''
          && !(paragraph.length > 0 && mdStartsBlock(lines[i], lines[i + 1]))) {
          paragraph.push(lines[i])
          i += 1
        }
        if (paragraph.length === 0) {
          i += 1
          continue
        }
        blocks.push(h('p', { className: 'agy-md-p', key },
          mdInline(paragraph.join('\n'), options, `${key}p`)))
      }
      return blocks
    }

    /**
     * Markdown document with an accessible Preview / Markdown source toggle.
     *
     * Used by the orchestration plan panel and the inline agy tool card
     * answers. The renderer builds React elements directly, so raw HTML in a
     * model answer never becomes executable markup.
     */
    function MarkdownDocument({ text, t, label, contentClassName, openFile, openTitle, defaultMode }) {
      const initialMode = defaultMode === 'source' ? 'source' : 'preview'
      const [storedMode, setMode] = useState(initialMode)
      const mode = storedMode === 'source' ? 'source' : (storedMode === 'preview' ? 'preview' : initialMode)
      const lookup = key => (typeof t === 'function' ? t(key) : key)
      const source = String(text ?? '').replace(/\r\n?/g, '\n')
      const blocks = renderMarkdownBlocks(source, { openFile, openTitle })
      const preview = contentClassName === undefined
        ? h('div', { className: 'agy-md-body', key: 'body' }, blocks)
        : h('div', { className: contentClassName, key: 'body' },
            h('div', { className: 'agy-md-body' }, blocks))
      const sourceClass = ['agy-md-source', contentClassName].filter(Boolean).join(' ')
      return h('div', { className: 'agy-md-doc', 'data-md-mode': mode }, [
        h('div', { className: 'agy-md-toolbar', key: 'toolbar' }, [
          label === undefined || label === null || label === ''
            ? null
            : h('span', { className: 'agy-md-label', key: 'label' }, String(label)),
          h('div', {
            className: 'agy-md-modes',
            key: 'modes',
            role: 'group',
            'aria-label': lookup('mdViewLabel'),
          }, [
            h('button', {
              type: 'button',
              key: 'preview',
              className: 'agy-md-mode',
              'data-md-mode': 'preview',
              'aria-pressed': mode === 'preview' ? 'true' : 'false',
              title: lookup('mdPreviewTitle'),
              onClick: () => setMode('preview'),
            }, lookup('mdPreview')),
            h('button', {
              type: 'button',
              key: 'source',
              className: 'agy-md-mode',
              'data-md-mode': 'source',
              'aria-pressed': mode === 'source' ? 'true' : 'false',
              title: lookup('mdSourceTitle'),
              onClick: () => setMode('source'),
            }, lookup('mdSource')),
          ]),
        ]),
        mode === 'preview'
          ? preview
          : h('pre', { className: sourceClass, key: 'body' }, source),
      ])
    }

    export { MarkdownDocument, renderMarkdownBlocks }
