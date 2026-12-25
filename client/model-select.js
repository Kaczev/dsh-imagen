/* Adapted from deepseek-ai/deepseek-harness, dsh-v0.2.2-rc.5 (9c2670d3), packages/client/ui-model-selection/src/client/ModelSelect.tsx. MIT; see DEEPSEEK-LICENSE. */
function imagenSearchStrip(value) {
    return String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[øØłŁđĐðÐıħĦŧŦ]/g, char => ({ 'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ð': 'd', 'Ð': 'D', 'ı': 'i', 'ħ': 'h', 'Ħ': 'H', 'ŧ': 't', 'Ŧ': 'T' })[char]).normalize('NFKC');
}
function imagenSearchFold(value) { return imagenSearchStrip(value).toLowerCase(); }

// Equivalent local ranking for the classic plugin bundle: name/id prefix,
// substring, then word-start subsequence, with catalog order breaking ties.
function rankImagenModels(models, query) {
    const terms = query.trim().split(/\s+/u).filter(Boolean).map(value => ({ stripped: imagenSearchStrip(value), folded: imagenSearchFold(value) })).filter(term => term.folded);
    if (!terms.length)
        return models;
    const scoreField = (value, term) => {
        if (!value)
            return undefined;
        const stripped = imagenSearchStrip(value), folded = stripped.toLowerCase();
        if (folded.startsWith(term.folded))
            return 4;
        if (folded.includes(term.folded))
            return 3;
        const starts = [];
        let offset = 0, previous = '';
        for (const current of stripped) {
            if (offset === 0 || !/[\p{L}\p{N}]/u.test(previous) || /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u.test(current) || /\p{Lu}/u.test(current) && /\p{Ll}/u.test(previous))
                starts.push(offset);
            previous = current;
            offset += current.length;
        }
        let best;
        for (const start of starts) {
            if (folded[start] !== term.folded[0])
                continue;
            let at = start + 1, gaps = 0, matched = true;
            for (let j = 1; j < term.folded.length; j++) {
                const next = folded.indexOf(term.folded[j], at);
                if (next < 0) {
                    matched = false;
                    break;
                }
                gaps += next - at;
                at = next + 1;
            }
            if (matched) {
                const score = 2 + 0.99 / (1 + gaps);
                best = best === undefined ? score : Math.max(best, score);
            }
        }
        return best;
    };
    const scored = [];
    models.forEach((model, index) => {
        let total = 0;
        for (const term of terms) {
            const fuzzy = [model.name, model.id].map(value => scoreField(value, term)).filter(value => value !== undefined);
            const description = model.description && imagenSearchFold(model.description).includes(term.folded) ? 1 : undefined;
            if (!fuzzy.length && description === undefined)
                return;
            total += Math.max(...fuzzy, description ?? 0);
        }
        scored.push({ model, index, score: total });
    });
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.map(entry => entry.model);
}

/**
 * Build the Imagen composer picker UI. Network/session ownership stays with
 * the caller; selection is controlled by `selected` and emitted via onSelect.
 * Models use Imagen option records; callbacks receive `{ id, resolution }`.
 */
function createImagenModelSelect({ R, ui, createPortal, t: text, glyph }) {
    const { useEffect, useLayoutEffect, useMemo, useId, useRef, useState } = R;
    const { MenuGroup, MenuSurface, observeStickyMenuGroups, IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCloseFillRegular, Input, isMobileDevice, StateDot } = ui;
    const label = (zh, en) => typeof text === 'function' ? text(zh, en) : en;
    const clsx = (...parts) => parts.filter(Boolean).join(' ');
    const names = {
        model: kind => kind === 'video' ? label('视频模型', 'Video model') : label('图片模型', 'Image model'), resolution: () => label('分辨率', 'Resolution'),
        off: () => label('关闭生成', 'Media off'), search: () => label('搜索模型', 'Search models'),
        clear: () => label('清除搜索', 'Clear search'), noResults: () => label('没有匹配的模型', 'No matching models'),
        empty: () => label('请在「插件 → Imagen → 配置」中添加模型或工作流', 'Add a model or workflow in Plugins → Imagen → Configuration'),
        loading: () => label('正在读取…', 'Loading…'), retry: () => label('重试', 'Retry'),
    };
    return function ImagenModelSelect({ models = [], selected = null, onSelect = () => {}, onOpen = () => {}, loading = false, error = null, onRetry = () => {}, sessionId, mediaType = 'image' }) {
        const [open, setOpen] = useState(false), [pane, setPane] = useState('root'), [query, setQuery] = useState(''), [highlightedIndex, setHighlightedIndex] = useState(null);
        const rootRef = useRef(null), triggerRef = useRef(null), searchRef = useRef(null), menuRef = useRef(null), groupsRef = useRef(null), rowRefs = useRef([]);
        const id = useId().replaceAll(':', '');
        const anchorStyle = { '--dsh-model-anchor': `--dsh-model-${id}` };
        const available = useMemo(() => Array.isArray(models) ? models.filter(model => {
            if (!model || model.id === 'off') return false;
            const outputs = model.outputTypes ?? model.capabilities?.outputTypes;
            const isVideo = model.kind !== 'comfy' && (model.mediaType === 'video' || outputs?.includes('video') || ['video', 'grok-video', 'seedance-ark', 'minimax-video-v2', 'happywan-dashscope'].includes(model.protocol));
            return mediaType === 'video' ? isVideo : !isVideo;
        }) : [], [models, mediaType]);
        const showSearch = available.length > 4;
        const active = available.find(model => model.id === selected?.id);
        const selectedOff = selected?.id === 'off';
        const providerGroups = useMemo(() => {
            const result = [];
            for (const model of available) {
                const groupId = model.kind === 'comfy' ? 'comfy' : String(model.id).split(':').slice(0, 2).join(':');
                let group = result.find(item => item.id === groupId);
                if (!group) {
                    group = { id: groupId, name: model.providerName || (groupId === 'comfy' ? 'ComfyUI' : 'API'), models: [] };
                    result.push(group);
                }
                group.models.push(model);
            }
            return result;
        }, [available]);
        const groups = useMemo(() => {
            const offGroup = { id: 'off', name: '', models: [{ id: 'off', name: names.off(), synthetic: true }] };
            const search = showSearch ? query.trim() : '';
            return [offGroup, ...providerGroups].map(group => ({ ...group, models: rankImagenModels(group.models, search) }))
                .filter(group => group.models.length > 0);
        }, [providerGroups, query, showSearch]);
        const visibleModels = groups.flatMap(group => group.models.map(model => ({ provider: group.id, model })));
        const currentIndex = visibleModels.findIndex(row => row.model.id === selected?.id);
        const activeIndex = Math.min(highlightedIndex ?? Math.max(0, currentIndex), visibleModels.length - 1);
        const visibleTiers = model => (model?.showResolution ?? model?.resolutionEnabled) === false ? [] : model?.resolutions || [];
        const usesDefaults = model => model?.showResolution != null || !!model?.defaults;
        const defaultTier = model => model?.defaults?.resolution ?? visibleTiers(model)[0] ?? '';
        const tiers = visibleTiers(active);
        const hasResolution = !!tiers.length;
        const choices = tiers;
        const currentTier = choices.includes(selected?.resolution) ? selected.resolution : defaultTier(active);
        const currentLabel = currentTier;
        const displayName = active?.name || (selectedOff ? names.off() : names.model(mediaType));
        const mode = active ? 'active' : selectedOff ? 'off' : loading ? 'loading' : 'off';
        const close = (restoreFocus = false) => {
            setOpen(false);
            setPane('root');
            if (restoreFocus)
                queueMicrotask(() => triggerRef.current?.focus());
        };
        const enter = () => {
            onOpen();
            setQuery('');
            setHighlightedIndex(null);
            setPane(active ? 'root' : 'model');
            setOpen(true);
        };
        const drill = next => {
            setQuery('');
            setHighlightedIndex(null);
            setPane(next);
        };
        const commit = choice => {
            const result = onSelect(choice);
            if (result?.then) void result.then(ok => { if (ok !== false) close(true); });
            else if (result !== false) close(true);
        };
        const chooseModel = model => {
            if (model.synthetic) return commit({ id: 'off', resolution: '' });
            // A blank selection follows the model's settings. Do not pin a
            // session override merely because the user switched models.
            const resolution = active?.id === model.id && hasResolution && currentTier !== defaultTier(model) ? currentTier : usesDefaults(model) ? '' : defaultTier(model);
            commit({ id: model.id, resolution });
        };
        const chooseResolution = resolution => {
            if (active) commit({ id: active.id, resolution: usesDefaults(active) && resolution === defaultTier(active) ? '' : resolution });
        };
        useEffect(() => { setOpen(false); setPane('root'); setQuery(''); setHighlightedIndex(null); }, [sessionId]);
        useEffect(() => {
            if (!open)
                return;
            const outside = event => {
                if (rootRef.current?.contains(event.target) || menuRef.current?.contains(event.target))
                    return;
                close();
            };
            document.addEventListener('mousedown', outside);
            return () => document.removeEventListener('mousedown', outside);
        }, [open]);
        useLayoutEffect(() => {
            if (!showSearch) {
                setQuery('');
                setHighlightedIndex(null);
            }
        }, [showSearch]);
        useEffect(() => {
            if (!open || pane === 'model') return;
            if ((pane === 'resolution' && !hasResolution) || !active) {
                setPane(active ? 'root' : 'model');
                return;
            }
            const menu = menuRef.current;
            const current = menu?.querySelector?.('[aria-checked="true"]') || menu?.querySelector?.('button:not(:disabled)');
            current?.focus();
        }, [open, pane, hasResolution, active?.id]);
        useEffect(() => {
            if (!open || pane !== 'model')
                return;
            if (showSearch && !isMobileDevice())
                searchRef.current?.focus();
            else
                rowRefs.current[Math.max(0, currentIndex)]?.focus();
        }, [open, pane, showSearch]);
        useEffect(() => {
            if (!open || !groupsRef.current)
                return;
            return observeStickyMenuGroups(groupsRef.current);
        }, [open, pane, groups]);
        useLayoutEffect(() => {
            if (open && pane === 'model' && activeIndex >= 0)
                rowRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
        }, [open, pane, activeIndex]);
        const changeQuery = value => { setQuery(value); setHighlightedIndex(0); };
        const back = () => {
            if (pane !== 'root' && active)
                setPane('root');
            else
                close(true);
        };
        const onKeyDown = event => {
            if (event.nativeEvent?.isComposing)
                return;
            if (event.key === 'Escape' && open) {
                event.preventDefault();
                back();
                return;
            }
            if (!open)
                return;
            if (pane === 'model' && showSearch && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                if (!loading && visibleModels.length)
                    setHighlightedIndex((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + visibleModels.length) % visibleModels.length);
                searchRef.current?.focus();
                return;
            }
            if (pane === 'model' && showSearch && event.target instanceof HTMLInputElement && (event.key === 'Enter' || event.key === 'Tab' && !event.shiftKey)) {
                if (event.key === 'Tab' && !visibleModels.length)
                    return;
                event.preventDefault();
                if (!loading && visibleModels[activeIndex])
                    chooseModel(visibleModels[activeIndex].model);
                return;
            }
            if (event.key === 'Tab' && event.shiftKey) {
                event.preventDefault();
                back();
                return;
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                const rows = Array.from(menuRef.current?.querySelectorAll('button[role="menuitem"],button[role="menuitemradio"]') || []).filter(row => !row.disabled);
                if (!rows.length)
                    return;
                event.preventDefault();
                const at = rows.indexOf(document.activeElement), direction = event.key === 'ArrowDown' ? 1 : -1;
                rows[(at < 0 ? (direction > 0 ? 0 : rows.length - 1) : (at + direction + rows.length) % rows.length)].focus();
            }
        };
        let rowIndex = 0;
        const status = active ? displayName : mode === 'loading' ? names.loading() : label('已关闭', 'Off');
        const currentAria = `${names.model(mediaType)} · ${status}${hasResolution ? ` · ${currentLabel}` : ''}`;
        const menu = open && R.createElement(MenuSurface, { ref: menuRef, id: `${id}-menu`, className: 'imn-ms-menu', style: anchorStyle, role: pane === 'model' ? 'group' : 'menu', 'aria-label': pane === 'resolution' ? names.resolution() : names.model(mediaType), 'aria-busy': loading },
            pane === 'root' && R.createElement(R.Fragment, null,
                R.createElement('button', { type: 'button', role: 'menuitem', className: 'imn-ms-cell', onClick: () => drill('model') }, R.createElement('span', { className: 'imn-ms-cellLabel' }, names.model(mediaType)), R.createElement('span', { className: 'imn-ms-cellValue' }, displayName), R.createElement(IconChevronRightOutlineRegular, { className: 'imn-ms-cellChevron' })),
                hasResolution && R.createElement('button', { type: 'button', role: 'menuitem', className: 'imn-ms-cell', onClick: () => drill('resolution') }, R.createElement('span', { className: 'imn-ms-cellLabel' }, names.resolution()), R.createElement('span', { className: 'imn-ms-cellValue' }, currentLabel), R.createElement(IconChevronRightOutlineRegular, { className: 'imn-ms-cellChevron' }))),
            pane === 'model' && R.createElement(R.Fragment, null,
                showSearch && R.createElement('div', { className: 'imn-ms-searchRow' }, R.createElement(Input, { ref: searchRef, className: clsx('imn-ms-search', query && 'imn-ms-searchWithQuery'), type: 'text', role: 'searchbox', 'aria-controls': `${id}-models`, 'aria-activedescendant': activeIndex >= 0 ? `${id}-model-${activeIndex}` : undefined, 'aria-label': names.search(), placeholder: names.search(), value: query, readOnly: loading, onChange: event => changeQuery(event.target.value) }), query && R.createElement('button', { type: 'button', className: 'imn-ms-searchClear', 'aria-label': names.clear(), disabled: loading, onClick: () => { changeQuery(''); searchRef.current?.focus(); } }, R.createElement(IconCloseFillRegular, null))),
                loading && R.createElement('div', { className: 'imn-ms-status', role: 'status' }, names.loading()),
                error && R.createElement('div', { className: 'imn-ms-error', role: 'alert' }, R.createElement('span', null, typeof error === 'string' ? error : error.message || String(error)), R.createElement('button', { type: 'button', className: 'imn-ms-retry', onClick: onRetry }, names.retry())),
                R.createElement('div', { ref: groupsRef, id: `${id}-models`, className: clsx('imn-ms-groups', 'scrollable'), role: 'menu', 'aria-label': names.model(mediaType), hidden: !visibleModels.length }, groups.map(group => {
                    const items = group.models.map(model => {
                        const index = rowIndex++, isSelected = selected?.id === model.id;
                        return R.createElement('button', { ref: node => { rowRefs.current[index] = node; }, key: model.id, id: `${id}-model-${index}`, type: 'button', role: 'menuitemradio', 'aria-checked': isSelected, tabIndex: showSearch ? -1 : 0, 'data-highlighted': index === activeIndex ? '' : undefined, className: clsx('imn-ms-option', 'imn-ms-modelOption', isSelected && 'imn-ms-selected', index === activeIndex && 'imn-ms-optionActive'), disabled: loading, title: model.name, onFocus: () => setHighlightedIndex(index), onMouseMove: () => {
                            if (!showSearch) rowRefs.current[index]?.focus({ preventScroll: true });
                            setHighlightedIndex(index);
                        }, onClick: () => chooseModel(model) }, R.createElement('span', { className: 'imn-ms-optionCopy' }, R.createElement('span', { className: 'imn-ms-modelName' }, model.name || model.id)), R.createElement('span', { className: 'imn-ms-check' }, loading && isSelected ? R.createElement(StateDot, { state: 'ongoing' }) : isSelected ? R.createElement(IconCheckOutlineRegular, null) : null));
                    });
                    return group.id === 'off' ? items : R.createElement(MenuGroup, { key: group.id, label: group.name }, ...items);
                })),
                !loading && !error && (available.length === 0 ? R.createElement('div', { className: 'imn-ms-empty', role: 'status' }, names.empty()) : !visibleModels.length ? R.createElement('div', { className: 'imn-ms-empty', role: 'status' }, names.noResults()) : null)),
            pane === 'resolution' && hasResolution && R.createElement(R.Fragment, null,
                R.createElement('button', { type:'button', role:'menuitem', className:'imn-ms-cell imn-ms-back', onClick:back }, glyph('left',16), label('返回','Back')),
                error && R.createElement('div', { className: 'imn-ms-error', role: 'alert' }, R.createElement('span', null, typeof error === 'string' ? error : error.message || String(error)), R.createElement('button', { type: 'button', className: 'imn-ms-retry', onClick: onRetry }, names.retry())),
                R.createElement('div', { className: clsx('imn-ms-groups', 'scrollable') }, ...choices.map(resolution => R.createElement('button', { key: resolution, type: 'button', role: 'menuitemradio', 'aria-checked': currentTier === resolution, className: clsx('imn-ms-option', currentTier === resolution && 'imn-ms-selected'), disabled: loading, onClick: () => chooseResolution(resolution) }, R.createElement('span', { className: 'imn-ms-optionCopy' }, R.createElement('span', { className: 'imn-ms-modelName' }, resolution)), R.createElement('span', { className: 'imn-ms-check' }, currentTier === resolution ? R.createElement(IconCheckOutlineRegular, null) : null))))));
        return R.createElement('div', { ref: rootRef, className: clsx('imn-ms-root', 'imn-composer'), 'data-state': mode, onKeyDown, onBlur: event => { if (event.relatedTarget instanceof Node && (rootRef.current?.contains(event.relatedTarget) || menuRef.current?.contains(event.relatedTarget))) return; close(); } },
            R.createElement('button', { ref: triggerRef, type: 'button', className: 'imn-ms-trigger', 'data-state': mode, style: anchorStyle, 'aria-label': currentAria, 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': open ? `${id}-menu` : undefined, title: currentAria, 'aria-busy': loading, onClick: () => open ? close(true) : enter() },
                glyph(mode === 'off' ? `${mediaType}-off` : mediaType, 16, 'imn-ms-triggerIcon'),
                R.createElement('span', { className: 'imn-ms-triggerLabel' }, displayName),
                hasResolution && !!currentTier && R.createElement('span', { className: 'imn-ms-triggerEffort' }, currentTier),
                loading ? R.createElement(StateDot, { state: 'ongoing' }) : R.createElement(IconChevronDownOutlineRegular, { className: clsx('imn-ms-chevron', open && 'imn-ms-chevronOpen') })),
            menu && createPortal(menu, document.body));
    };
}
