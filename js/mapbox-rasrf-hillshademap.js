// Copyright (c) 2024 YA-androidapp(https://github.com/yzkn) All rights reserved.


const NOWCAST_URL = 'https://www.jma.go.jp/bosai/jmatile/data/rasrf/targetTimes.json';

var map = new maplibregl.Map({
    container: 'map',
    hash: true,
    style: {
        version: 8,
        sources: {
            slopemap: {
                type: "raster",
                tiles: [
                    "https://cyberjapandata.gsi.go.jp/xyz/hillshademap/{z}/{x}/{y}.png",
                ],
                tileSize: 256,
                attribution:
                    "<a href='https://maps.gsi.go.jp/development/ichiran.html' target='_blank'>地理院タイル</a>",
            },
        },
        layers: [
            {
                id: "slopemap",
                type: "raster",
                source: "slopemap"
            },
        ],
    },
    center: [138.71269226074222, 35.91685961322499],
    zoom: 7,
    maxZoom: 18,
    minZoom: 0,
    localIdeographFontFamily: false
});

map.on('load', () => {
    map.addSource('All', {
        'type': 'vector',
        'tiles': [
            'https://yzkn.github.io/MyKMLsMap/tiles/{z}/{x}/{y}.pbf'
        ],
        'minzoom': 0,
        'maxzoom': 18
    });
    map.addLayer(
        {
            'id': 'All',
            'type': 'line',
            'source': 'All',
            'source-layer': 'All',
            'layout': {
                'line-cap': 'round',
                'line-join': 'round'
            },
            'paint': {
                'line-opacity': 0.8,
                'line-color': 'rgb(255, 0, 0)',
                'line-width': 1
            }
        }
    );

    fetch(NOWCAST_URL)
        .then(function (data) {
            return data.json();
        })
        .then(function (json) {
            // 最小値を取得にはjson[0].validtime
            json.sort(function (a, b) {
                return a.validtime - b.validtime;
            });

            json.forEach(element => {
                const basetime = element.basetime;
                const validtime = element.validtime;
                const sourceId = `Nowcast${basetime}${validtime}`;

                map.addSource(sourceId, {
                    'type': 'raster',
                    'tiles': [
                        `https://www.jma.go.jp/bosai/jmatile/data/rasrf/${element.basetime}/immed/${element.validtime}/surf/rasrf/{z}/{x}/{y}.png`
                    ],
                    'minzoom': 4,
                    'maxzoom': 14
                });
                map.addLayer(
                    {
                        'id': sourceId,
                        'type': 'raster',
                        'source': sourceId,
                        'source-layer': sourceId
                    }
                );
                map.setPaintProperty(sourceId, "raster-opacity", 0.1);
            });
        });
});

map.addControl(new maplibregl.NavigationControl(), 'bottom-right');
map.addControl(new maplibregl.ScaleControl());
map.addControl(new MaplibreExportControl.MaplibreExportControl({
    Format: MaplibreExportControl.Format.PNG,
    DPI: MaplibreExportControl.DPI[400],
    scalebarOptions: { visibility: 'none' },
    northIconOptions: { visibility: 'none' }
}), 'bottom-right');

map.addControl(
    new maplibregl.GeolocateControl({
        positionOptions: {
            enableHighAccuracy: true
        },
        trackUserLocation: true,
        showUserHeading: true
    }),
    'bottom-right'
);
