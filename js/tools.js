// Copyright (c) 2024 YA-androidapp(https://github.com/yzkn) All rights reserved.

// 全ページ共通の道具（各ページのスクリプトが作ったグローバルの `map` に足す）。
// 読み込む順: maplibre-gl → 各ページの js → js/geo/muni.js → js/geo/revgeocoding.js → このファイル


(function () {
    'use strict';

    if (typeof map === 'undefined') {
        return;
    }

    const TOOLS = {};
    window.MyKMLsMapTools = TOOLS;


    // ---- 共通 -------------------------------------------------------------

    function createButton(label, title, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = title;
        button.setAttribute('aria-label', title);
        button.className = 'mkm-tool-button';
        button.textContent = label;
        button.addEventListener('click', onClick);
        return button;
    }

    function createGroup(className) {
        const container = document.createElement('div');
        container.className = 'maplibregl-ctrl maplibregl-ctrl-group' + (className ? ' ' + className : '');
        return container;
    }

    function downloadBlob(blob, fileName) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // 測定・描画など、地図のクリックを使う道具は同時に 1 つだけにする
    let activeTool = null;
    function activate(tool) {
        if (activeTool && activeTool !== tool) {
            activeTool.deactivate();
        }
        activeTool = tool;
    }
    function deactivated(tool) {
        if (activeTool === tool) {
            activeTool = null;
        }
    }
    TOOLS.activate = activate;
    TOOLS.deactivated = deactivated;


    // ---- F: 共有（位置・画像） --------------------------------------------

    function canReverseGeocode() {
        return typeof reverseGeocoding === 'function';
    }

    async function getPlaceName(lngLat) {
        if (!canReverseGeocode()) {
            return '';
        }
        try {
            const name = await reverseGeocoding(lngLat.lat, lngLat.lng);
            if (!name || name === '---' || name.indexOf('undefined') >= 0) {
                return '';
            }
            return name;
        } catch (e) {
            console.log('地名を取得できませんでした。', e);
            return '';
        }
    }

    async function shareLocation() {
        const center = map.getCenter();
        const name = await getPlaceName(center);
        const gMapURL = encodeURI(`https://www.google.com/maps/search/?query=${center.lat},${center.lng}`);
        const text = (name ? name + ' ' : '') + gMapURL;
        if (navigator.share) {
            navigator.share({ text: text, url: location.href }).catch((error) => {
                console.log('共有に失敗しました。', error);
            });
        } else if (navigator.clipboard) {
            navigator.clipboard.writeText(text + ' ' + location.href).then(() => {
                alert('共有の文をクリップボードにコピーしました。');
            });
        } else {
            console.log('共有に失敗しました。');
        }
    }

    function captureMapImage() {
        return new Promise((resolve, reject) => {
            // preserveDrawingBuffer なしでも、描画の直後なら canvas の中身を読める
            map.once('render', () => {
                try {
                    map.getCanvas().toBlob((blob) => {
                        if (blob) {
                            resolve(blob);
                        } else {
                            reject(new Error('画像を作れませんでした。'));
                        }
                    }, 'image/png');
                } catch (e) {
                    reject(e);
                }
            });
            map.triggerRepaint();
        });
    }

    async function shareImage() {
        let blob;
        try {
            blob = await captureMapImage();
        } catch (e) {
            console.log('画像を作れませんでした。', e);
            return;
        }
        const fileName = (document.title || 'map').replace(/[\\/:*?"<>|\s]+/g, '_') + '.png';
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            navigator.share({ files: [file], text: document.title }).catch((error) => {
                console.log('共有に失敗しました。', error);
            });
        } else {
            downloadBlob(blob, fileName);
        }
    }

    class ShareControl {
        onAdd() {
            this.container = createGroup('mkm-share');
            this.container.appendChild(createButton('🔗', '現在地（地図の中心）を共有', shareLocation));
            this.container.appendChild(createButton('📷', '地図の画像を共有（共有できない環境では保存）', shareImage));
            return this.container;
        }
        onRemove() {
            this.container.remove();
        }
    }


    // ---- F: 中心付近の地名をタイトルに -----------------------------------

    const baseTitle = document.title;
    let titleTimer = null;
    let titleSeq = 0;
    function updateTitle() {
        clearTimeout(titleTimer);
        titleTimer = setTimeout(async () => {
            const seq = ++titleSeq;
            if (map.getZoom() < 9) {
                document.title = baseTitle;
                return;
            }
            const name = await getPlaceName(map.getCenter());
            if (seq !== titleSeq) {
                return;
            }
            document.title = name ? `${name} | ${baseTitle}` : baseTitle;
        }, 1000);
    }
    if (canReverseGeocode()) {
        map.on('moveend', updateTitle);
        map.once('load', updateTitle);
    }


    // ---- A: ファイルの読み込み（KML・GPX・GeoJSON） -----------------------

    const IMPORT_COLORS = ['#0066ff', '#ff6600', '#009933', '#cc00cc', '#996633', '#00aaaa'];
    let importCount = 0;

    function extendBounds(bounds, coords) {
        if (typeof coords[0] === 'number') {
            bounds.extend([coords[0], coords[1]]);
        } else {
            coords.forEach((c) => extendBounds(bounds, c));
        }
    }

    function geometryCoords(geometry, list) {
        if (!geometry) {
            return;
        }
        if (geometry.type === 'GeometryCollection') {
            geometry.geometries.forEach((g) => geometryCoords(g, list));
        } else if (geometry.coordinates) {
            list.push(geometry.coordinates);
        }
    }

    function toFeatureCollection(name, text) {
        const lower = name.toLowerCase();
        if (lower.endsWith('.kml') || lower.endsWith('.gpx')) {
            if (typeof toGeoJSON === 'undefined') {
                throw new Error('KML・GPX の変換ライブラリを読み込めませんでした。');
            }
            const dom = new DOMParser().parseFromString(text, 'text/xml');
            if (dom.getElementsByTagName('parsererror').length) {
                throw new Error('XML として読めませんでした。');
            }
            return lower.endsWith('.kml') ? toGeoJSON.kml(dom) : toGeoJSON.gpx(dom);
        }
        const json = JSON.parse(text);
        if (json.type === 'FeatureCollection') {
            return json;
        }
        if (json.type === 'Feature') {
            return { type: 'FeatureCollection', features: [json] };
        }
        if (json.type && json.coordinates) {
            return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: json }] };
        }
        throw new Error('GeoJSON として読めませんでした。');
    }

    function addImportedData(name, data) {
        const id = 'mkm-import-' + (++importCount);
        const color = IMPORT_COLORS[(importCount - 1) % IMPORT_COLORS.length];
        map.addSource(id, { type: 'geojson', data: data });
        map.addLayer({
            id: id + '-fill', type: 'fill', source: id,
            filter: ['==', ['geometry-type'], 'Polygon'],
            paint: { 'fill-color': color, 'fill-opacity': 0.2 }
        });
        map.addLayer({
            id: id + '-line', type: 'line', source: id,
            filter: ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': color, 'line-width': 3, 'line-opacity': 0.9 }
        });
        map.addLayer({
            id: id + '-point', type: 'circle', source: id,
            filter: ['==', ['geometry-type'], 'Point'],
            paint: { 'circle-color': color, 'circle-radius': 5, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 }
        });
        map.on('click', id + '-point', (e) => showFeaturePopup(e));
        map.on('click', id + '-line', (e) => showFeaturePopup(e));

        const list = [];
        data.features.forEach((f) => geometryCoords(f.geometry, list));
        if (list.length) {
            const bounds = new maplibregl.LngLatBounds();
            list.forEach((c) => extendBounds(bounds, c));
            map.fitBounds(bounds, { padding: 40, maxZoom: 16 });
        }
        return { id: id, name: name, count: data.features.length };
    }

    function showFeaturePopup(e) {
        if (activeTool) {
            return;
        }
        const f = e.features && e.features[0];
        if (!f) {
            return;
        }
        const p = f.properties || {};
        const title = p.name || p.title || '';
        const desc = p.description || p.desc || '';
        if (!title && !desc) {
            return;
        }
        const div = document.createElement('div');
        const strong = document.createElement('strong');
        strong.textContent = title;
        div.appendChild(strong);
        if (desc) {
            const pDesc = document.createElement('div');
            pDesc.textContent = typeof desc === 'string' ? desc : JSON.stringify(desc);
            div.appendChild(pDesc);
        }
        new maplibregl.Popup().setLngLat(e.lngLat).setDOMContent(div).addTo(map);
    }

    async function importFiles(files) {
        const results = [];
        for (const file of files) {
            try {
                const text = await file.text();
                const data = toFeatureCollection(file.name, text);
                results.push(addImportedData(file.name, data));
            } catch (e) {
                alert(`${file.name} を読み込めませんでした。KML・GPX・GeoJSON に対応しています（KMZ は未対応）。\n${e.message}`);
            }
        }
        return results;
    }
    TOOLS.importText = (name, text) => addImportedData(name, toFeatureCollection(name, text));

    class ImportControl {
        onAdd() {
            this.input = document.createElement('input');
            this.input.type = 'file';
            this.input.accept = '.kml,.gpx,.geojson,.json';
            this.input.multiple = true;
            this.input.style.display = 'none';
            this.input.addEventListener('change', () => {
                importFiles([...this.input.files]);
                this.input.value = '';
            });
            this.container = createGroup('mkm-import');
            this.container.appendChild(createButton('📂', 'KML・GPX・GeoJSON を読み込む（地図にドラッグ＆ドロップでも可）', () => this.input.click()));
            this.container.appendChild(this.input);
            return this.container;
        }
        onRemove() {
            this.container.remove();
        }
    }

    const mapContainer = map.getContainer();
    mapContainer.addEventListener('dragover', (e) => {
        if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        }
    });
    mapContainer.addEventListener('drop', (e) => {
        if (e.dataTransfer && e.dataTransfer.files.length) {
            e.preventDefault();
            importFiles([...e.dataTransfer.files]);
        }
    });


    // ---- C: 背景地図の切り替え -------------------------------------------

    const GSI_ATTRIBUTION = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>';
    const BASEMAPS = [
        { id: 'default', name: 'このページの地図' },
        { id: 'gsi-std', name: '地理院 標準', tiles: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', maxzoom: 18, attribution: GSI_ATTRIBUTION },
        { id: 'gsi-pale', name: '地理院 淡色', tiles: 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', maxzoom: 18, attribution: GSI_ATTRIBUTION },
        { id: 'gsi-photo', name: '地理院 写真', tiles: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg', maxzoom: 18, attribution: GSI_ATTRIBUTION },
        { id: 'gsi-relief', name: '地理院 色別標高', tiles: 'https://cyberjapandata.gsi.go.jp/xyz/relief/{z}/{x}/{y}.png', maxzoom: 15, attribution: GSI_ATTRIBUTION },
        { id: 'osm', name: 'OpenStreetMap', tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxzoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors' }
    ];
    const BASEMAP_LAYER = 'mkm-basemap';

    // ページのスタイルが持つ（＝背景地図の）ソース。ページが load のあとに足すソース（KML・雨雲など）は含めない
    let baseSources = null;
    function captureBaseSources() {
        if (!baseSources) {
            baseSources = new Set(Object.keys(map.getStyle().sources || {}));
        }
    }
    // isStyleLoaded() はタイルの読み込み中も false になるので、スタイルそのものの読み込みを見る。
    // スタイルを直接書いたページでは、style.load がこのファイルの実行より前に終わっている
    function styleIsLoaded() {
        return !!(map.style && map.style._loaded);
    }
    if (styleIsLoaded()) {
        captureBaseSources();
    } else {
        map.once('style.load', captureBaseSources);
    }

    function isBaseLayer(layer) {
        return layer.id !== BASEMAP_LAYER && (layer.type === 'background' || (layer.source && baseSources.has(layer.source)));
    }

    const hiddenBaseLayers = new Map();
    let currentBasemap = 'default';

    function setBasemap(basemapId) {
        captureBaseSources();
        const basemap = BASEMAPS.find((b) => b.id === basemapId) || BASEMAPS[0];
        if (map.getLayer(BASEMAP_LAYER)) {
            map.removeLayer(BASEMAP_LAYER);
        }
        if (map.getSource(BASEMAP_LAYER)) {
            map.removeSource(BASEMAP_LAYER);
        }
        const layers = map.getStyle().layers;
        if (basemap.id === 'default') {
            hiddenBaseLayers.forEach((visibility, id) => {
                if (map.getLayer(id)) {
                    map.setLayoutProperty(id, 'visibility', visibility);
                }
            });
            hiddenBaseLayers.clear();
        } else {
            layers.filter(isBaseLayer).forEach((layer) => {
                if (!hiddenBaseLayers.has(layer.id)) {
                    hiddenBaseLayers.set(layer.id, map.getLayoutProperty(layer.id, 'visibility') || 'visible');
                }
                map.setLayoutProperty(layer.id, 'visibility', 'none');
            });
            map.addSource(BASEMAP_LAYER, {
                type: 'raster', tiles: [basemap.tiles], tileSize: 256, maxzoom: basemap.maxzoom, attribution: basemap.attribution
            });
            const firstOverlay = layers.find((layer) => !isBaseLayer(layer) && layer.id !== BASEMAP_LAYER);
            map.addLayer({ id: BASEMAP_LAYER, type: 'raster', source: BASEMAP_LAYER }, firstOverlay ? firstOverlay.id : undefined);
        }
        currentBasemap = basemap.id;
    }
    TOOLS.setBasemap = setBasemap;
    TOOLS.getBasemap = () => currentBasemap;

    class BasemapControl {
        onAdd() {
            this.container = createGroup('mkm-basemap');
            const select = document.createElement('select');
            select.title = '背景地図';
            select.setAttribute('aria-label', '背景地図');
            BASEMAPS.forEach((b) => {
                const option = document.createElement('option');
                option.value = b.id;
                option.textContent = b.name;
                select.appendChild(option);
            });
            select.addEventListener('change', () => {
                if (styleIsLoaded()) {
                    setBasemap(select.value);
                } else {
                    map.once('style.load', () => setBasemap(select.value));
                }
            });
            this.container.appendChild(select);
            return this.container;
        }
        onRemove() {
            this.container.remove();
        }
    }


    // ---- D: 距離の計測 ---------------------------------------------------

    const MEASURE = 'mkm-measure';

    function distanceMeters(a, b) {
        const R = 6371008.8;
        const toRad = Math.PI / 180;
        const dLat = (b[1] - a[1]) * toRad;
        const dLng = (b[0] - a[0]) * toRad;
        const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLng / 2) ** 2;
        return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    function formatDistance(m) {
        return m < 1000 ? `${m.toFixed(0)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
    }

    class MeasureControl {
        constructor() {
            this.points = [];
            this.active = false;
            this.onClick = (e) => this.addPoint([e.lngLat.lng, e.lngLat.lat]);
        }
        onAdd() {
            this.container = createGroup('mkm-measure');
            this.button = createButton('📏', '距離を測る（地図をクリックして点を足す。もう一度押すと終了）', () => this.toggle());
            this.container.appendChild(this.button);
            this.label = document.createElement('div');
            this.label.className = 'mkm-measure-label';
            this.label.hidden = true;
            map.getContainer().appendChild(this.label);
            return this.container;
        }
        onRemove() {
            this.deactivate();
            this.label.remove();
            this.container.remove();
        }
        toggle() {
            if (this.active) {
                this.deactivate();
            } else {
                this.activate();
            }
        }
        activate() {
            activate(this);
            this.active = true;
            this.points = [];
            this.button.classList.add('mkm-active');
            map.getCanvas().style.cursor = 'crosshair';
            map.doubleClickZoom.disable();
            if (!map.getSource(MEASURE)) {
                map.addSource(MEASURE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
                map.addLayer({
                    id: MEASURE + '-line', type: 'line', source: MEASURE, filter: ['==', ['geometry-type'], 'LineString'],
                    paint: { 'line-color': '#000000', 'line-width': 2, 'line-dasharray': [2, 1] }
                });
                map.addLayer({
                    id: MEASURE + '-point', type: 'circle', source: MEASURE, filter: ['==', ['geometry-type'], 'Point'],
                    paint: { 'circle-color': '#ffffff', 'circle-radius': 4, 'circle-stroke-color': '#000000', 'circle-stroke-width': 2 }
                });
            }
            map.on('click', this.onClick);
            this.render();
        }
        deactivate() {
            if (!this.active) {
                return;
            }
            this.active = false;
            this.points = [];
            this.button.classList.remove('mkm-active');
            map.getCanvas().style.cursor = '';
            map.doubleClickZoom.enable();
            map.off('click', this.onClick);
            [MEASURE + '-line', MEASURE + '-point'].forEach((id) => map.getLayer(id) && map.removeLayer(id));
            if (map.getSource(MEASURE)) {
                map.removeSource(MEASURE);
            }
            this.label.hidden = true;
            deactivated(this);
        }
        addPoint(lngLat) {
            this.points.push(lngLat);
            this.render();
        }
        total() {
            let sum = 0;
            for (let i = 1; i < this.points.length; i++) {
                sum += distanceMeters(this.points[i - 1], this.points[i]);
            }
            return sum;
        }
        render() {
            const features = this.points.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }));
            if (this.points.length > 1) {
                features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: this.points } });
            }
            const source = map.getSource(MEASURE);
            if (source) {
                source.setData({ type: 'FeatureCollection', features: features });
            }
            this.label.hidden = false;
            this.label.textContent = this.points.length < 2
                ? '距離: 地図をクリックして点を足してください'
                : `距離: ${formatDistance(this.total())}（${this.points.length} 点）`;
        }
    }
    const measureControl = new MeasureControl();
    TOOLS.measure = measureControl;


    // ---- E: 図形の描画・編集（Terra Draw） --------------------------------

    const DRAW_MODES = [
        { mode: 'point', label: '📍', title: '点を置く' },
        { mode: 'linestring', label: '〰️', title: '線を引く（ダブルクリック〈最後の点をもう一度クリック〉で終了）' },
        { mode: 'polygon', label: '⬠', title: '多角形を描く（最初の点をクリックして閉じる）' },
        { mode: 'rectangle', label: '▭', title: '四角形を描く' },
        { mode: 'circle', label: '◯', title: '円を描く' },
        { mode: 'select', label: '👆', title: '選んで動かす・頂点を編集する（Delete で削除）' }
    ];

    function editableFlags() {
        return {
            feature: {
                draggable: true,
                coordinates: { draggable: true, midpoints: true, deletable: true }
            }
        };
    }

    class DrawControl {
        constructor() {
            this.draw = null;
            this.active = false;
            this.modeButtons = new Map();
        }
        available() {
            return typeof terraDraw !== 'undefined' && typeof terraDrawMaplibreGlAdapter !== 'undefined';
        }
        onAdd() {
            this.container = createGroup('mkm-draw');
            this.toggleButton = createButton('✏️', '図形を描く・編集する', () => (this.active ? this.deactivate() : this.activate()));
            this.container.appendChild(this.toggleButton);
            this.panel = document.createElement('div');
            this.panel.className = 'mkm-draw-panel';
            this.panel.hidden = true;
            DRAW_MODES.forEach((m) => {
                const button = createButton(m.label, m.title, () => this.setMode(m.mode));
                this.modeButtons.set(m.mode, button);
                this.panel.appendChild(button);
            });
            this.panel.appendChild(createButton('💾', '描いた図形を GeoJSON で保存', () => this.save()));
            this.panel.appendChild(createButton('🗑️', '描いた図形をすべて消す', () => {
                if (this.draw && this.draw.getSnapshot().length && confirm('描いた図形をすべて消しますか？')) {
                    this.draw.clear();
                }
            }));
            this.container.appendChild(this.panel);
            if (!this.available()) {
                this.toggleButton.disabled = true;
                this.toggleButton.title = '描画のライブラリを読み込めませんでした';
            }
            return this.container;
        }
        onRemove() {
            this.deactivate();
            this.container.remove();
        }
        ensureDraw() {
            if (this.draw) {
                return this.draw;
            }
            const td = terraDraw;
            this.draw = new td.TerraDraw({
                adapter: new terraDrawMaplibreGlAdapter.TerraDrawMapLibreGLAdapter({ map: map }),
                modes: [
                    new td.TerraDrawPointMode(),
                    new td.TerraDrawLineStringMode(),
                    new td.TerraDrawPolygonMode(),
                    new td.TerraDrawRectangleMode(),
                    new td.TerraDrawCircleMode(),
                    new td.TerraDrawSelectMode({
                        flags: {
                            point: { feature: { draggable: true } },
                            linestring: editableFlags(),
                            polygon: editableFlags(),
                            rectangle: { feature: { draggable: true } },
                            circle: { feature: { draggable: true } }
                        }
                    })
                ]
            });
            this.draw.start();
            return this.draw;
        }
        activate() {
            if (!this.available()) {
                return;
            }
            activate(this);
            this.ensureDraw();
            this.active = true;
            this.toggleButton.classList.add('mkm-active');
            this.panel.hidden = false;
            map.doubleClickZoom.disable();
            this.setMode('linestring');
        }
        deactivate() {
            if (!this.active) {
                return;
            }
            this.active = false;
            this.toggleButton.classList.remove('mkm-active');
            this.panel.hidden = true;
            map.doubleClickZoom.enable();
            if (this.draw) {
                // 描いた図形は残し、操作だけを止める
                this.draw.setMode('static');
            }
            this.modeButtons.forEach((b) => b.classList.remove('mkm-active'));
            deactivated(this);
        }
        setMode(mode) {
            if (!this.active) {
                this.activate();
            }
            this.draw.setMode(mode);
            this.modeButtons.forEach((b, m) => b.classList.toggle('mkm-active', m === mode));
        }
        toGeoJSON() {
            const features = this.draw ? this.draw.getSnapshot() : [];
            return { type: 'FeatureCollection', features: features };
        }
        save() {
            const data = this.toGeoJSON();
            if (!data.features.length) {
                alert('保存する図形がありません。');
                return;
            }
            downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/geo+json' }), 'drawing.geojson');
        }
    }
    const drawControl = new DrawControl();
    TOOLS.draw = drawControl;


    map.addControl(drawControl, 'top-right');
    map.addControl(measureControl, 'top-right');
    map.addControl(new BasemapControl(), 'top-left');
    map.addControl(new ImportControl(), 'top-left');
    map.addControl(new ShareControl(), 'top-left');
})();
