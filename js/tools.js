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


    map.addControl(new ShareControl(), 'top-right');
})();
