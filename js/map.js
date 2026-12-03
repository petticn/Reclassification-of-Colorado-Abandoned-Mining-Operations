// Colorado Abandoned Mining Operations - Hazard Risk Map
// Base layers, clustered mine sites, hazard overlays, layers menu, legend,
// scale bar, north arrow, and zoom slider.

// ---- Hazard classification metadata (site markers, popups, legend) ----
var riskMeta = [
  { name: "Non-Hazardous",  color: "#2ecc71", stroke: "#1f8b4c", text: "#222222" },
  { name: "Moderate Hazard", color: "#f1c40f", stroke: "#b7960b", text: "#222222" },
  { name: "Extreme Hazard",  color: "#e74c3c", stroke: "#a93226", text: "#ffffff" }
];

// ---- Gradational cluster badge colors ----
// The badge color is a MIX of all sites in the cluster: each site contributes its hazard
// level (0=Non-Hazardous, 1=Moderate, 2=Extreme) to an average score, which is then
// interpolated along the green -> yellow -> red ramp.
function mixColor(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t)
  ];
}
var GRAD_GREEN  = [110, 204, 57];   // #6ecc39
var GRAD_YELLOW = [240, 194, 12];   // #f0c20c
var GRAD_RED    = [241, 128, 23];   // #f18017
function hazardColor(score) {      // score in [0, 2]
  if (score <= 1) { return mixColor(GRAD_GREEN, GRAD_YELLOW, Math.max(0, score)); }
  return mixColor(GRAD_YELLOW, GRAD_RED, Math.min(1, score - 1));
}
function lighten(c, amount) { return mixColor(c, [255, 255, 255], amount); }
function rgbStr(c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }

// ---- Map (zoom slider replaces the +/- buttons, so zoomControl is off) ----
var map = L.map('map', {
  center: [39.0, -105.5],
  zoom: 7,
  zoomControl: false,
  minZoom: 4,
  maxZoom: 18,
  zoomSnap: 0.25,   // quarter-level steps: 4x finer than whole levels -> smooth slider
  zoomDelta: 0.5    // half-level steps for wheel / double-click zoom
});

// ---- Zoom slider control (vertical track with a draggable knob) ----
var ZoomSlider = L.Control.extend({
  options: { position: 'topleft' },
  onAdd: function (map) {
    var MIN = map.getMinZoom();
    var MAX = map.getMaxZoom();
    var range = Math.max(1, MAX - MIN);

    var container  = L.DomUtil.create('div', 'zoom-slider');
    var capTop     = L.DomUtil.create('div', 'zoom-slider-cap', container);
    var track      = L.DomUtil.create('div', 'zoom-slider-track', container);
    var knob       = L.DomUtil.create('div', 'zoom-slider-knob', track);
    var capBottom  = L.DomUtil.create('div', 'zoom-slider-cap', container);
    var label      = L.DomUtil.create('div', 'zoom-slider-label', container);
    capTop.textContent = '+';
    capBottom.textContent = '\u2212';   // minus sign

    var dragging = false;

    function updateFromZoom() {
      var z = map.getZoom();
      var t = Math.max(0, Math.min(1, (z - MIN) / range));
      knob.style.top = ((1 - t) * 100) + '%';   // top of track = zoomed in
      label.textContent = Math.round(z * 10) / 10;
    }

    function setZoomFromY(clientY) {
      var rect = track.getBoundingClientRect();
      var t = 1 - (clientY - rect.top) / rect.height;   // 0 at bottom .. 1 at top
      t = Math.max(0, Math.min(1, t));
      var z = MIN + t * range;   // fractional; Leaflet snaps to zoomSnap (0.25)
      // Skip calls that would land within the same quarter step - this rate-limits
      // zoom updates during a drag to one per 0.25 level, keeping the re-clustering
      // (21k sites) from thrashing while the motion stays smooth.
      if (Math.abs(z - map.getZoom()) < 0.2) { return; }
      map.setZoom(z, { animate: false });
    }

    // Pointer events cover mouse, touch, and pen; the track handles all input
    // (the knob is purely visual, with pointer-events: none in CSS).
    track.addEventListener('pointerdown', function (e) {
      dragging = true;
      try { track.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      setZoomFromY(e.clientY);
      e.preventDefault();
    });
    track.addEventListener('pointermove', function (e) {
      if (dragging) { setZoomFromY(e.clientY); e.preventDefault(); }
    });
    track.addEventListener('pointerup', function () { dragging = false; });
    track.addEventListener('pointercancel', function () { dragging = false; });

    // Keep map interactions (click/drag/wheel) from firing through the control.
    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.disableScrollPropagation(container);

    map.on('zoom zoomend', updateFromZoom);
    updateFromZoom();
    return container;
  }
});
map.addControl(new ZoomSlider());

// ---- Base layers (switchable in the Layers menu) ----
var esriTopo = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 18,
  attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, TomTom, USGS, FAO, NPS'
}).addTo(map);

var osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '&copy; OpenStreetMap contributors'
});

// ---- Custom pane so spiderfied mine markers render above the cluster badges ----
map.createPane('sitesPane');
map.getPane('sitesPane').style.zIndex = 620;          // above markerPane(600), below tooltip(650)/popup(700)
map.getPane('sitesPane').style.pointerEvents = 'auto';

// ---- Mine site clusters (badge color = gradational mix of all clustered sites) ----
var markers = L.markerClusterGroup({
  maxClusterRadius: 40,
  showCoverageOnHover: false,
  spiderfyOnMaxZoom: true,
  spiderfyDistanceMultiplier: 2,
  iconCreateFunction: function (cluster) {
    var child = cluster.getAllChildMarkers();
    var sum = 0;
    for (var i = 0; i < child.length; i++) { sum += (child[i].riskCode || 0); }
    var score = child.length ? sum / child.length : 0;
    var base  = hazardColor(score);
    var outer = lighten(base, 0.45);
    var count = cluster.getChildCount();
    return L.divIcon({
      className: 'risk-cluster',
      iconSize: L.point(40, 40),
      html: '<div class="risk-cluster-outer" style="background:' + rgbStr(outer) + ';">' +
            '<div class="risk-cluster-inner" style="background:' + rgbStr(base) + ';color:#332600;">' + count + '</div></div>'
    });
  }
});

points.forEach(function (p) {
  var lat = p[0], lng = p[1], code = p[2], count = p[3], hazards = p[4];
  var meta = riskMeta[code];
  var marker = L.circleMarker([lat, lng], {
    pane: 'sitesPane',
    radius: 6,
    color: meta.stroke,
    weight: 1,
    fillColor: meta.color,
    fillOpacity: 0.85
  });
  marker.riskCode = code;   // read by iconCreateFunction to compute the mixed badge color
  marker.bindPopup(
    '<div style="font-family:Arial,Helvetica,sans-serif;min-width:200px;">' +
    '<div style="font-weight:bold;font-size:14px;margin-bottom:4px;">' +
    '<span style="color:' + meta.color + ';">&#9679;</span> ' + meta.name + '</div>' +
    '<b>Hazard Class:</b> ' + meta.name + '<br>' +
    '<b>Count:</b> ' + count + '<br>' +
    '<b>Hazards Present:</b> ' + hazards +
    '</div>'
  );
  markers.addLayer(marker);
});
map.addLayer(markers);   // Mine Sites shown by default

// ---- Hazard overlay layers (off by default; add them via the Layers menu) ----
// GeoJSON is embedded as JS data files (js/alluvial-aquifers-data.js and
// js/municipal-boundaries-data.js) so the layers work whether the map is opened
// from disk (file://) or served over HTTP.
var alluvialStyle   = { color: '#1b4f72', weight: 1, fillColor: '#2980b9', fillOpacity: 0.30 };
var municipalStyle  = { color: '#5b2c6f', weight: 1, fillColor: '#8e44ad', fillOpacity: 0.30 };
var streamsStyle    = { color: '#0e6655', weight: 1, fillColor: '#16a085', fillOpacity: 0.35 };

var alluvialLayer = L.geoJSON(alluvialAquifersGeoJSON, {
  style: alluvialStyle,
  onEachFeature: function (feature, layer) {
    var basin = (feature.properties && feature.properties.River_Basi) ? feature.properties.River_Basi : '';
    layer.bindPopup(
      '<div style="font-family:Arial,Helvetica,sans-serif;min-width:170px;">' +
      '<b>Alluvial Aquifer Buffer (1.7 km)</b><br>' +
      'River Basin: ' + basin +
      '</div>'
    );
  }
});

var municipalLayer = L.geoJSON(municipalBoundariesGeoJSON, {
  style: municipalStyle,
  onEachFeature: function (feature, layer) {
    var name = (feature.properties && feature.properties.cityname) ? feature.properties.cityname : '';
    layer.bindPopup(
      '<div style="font-family:Arial,Helvetica,sans-serif;min-width:170px;">' +
      '<b>Municipal Boundary (100 ft buffer)</b><br>' +
      'Municipality: ' + name +
      '</div>'
    );
  }
});

// Streams layer from the ArcGIS FeatureServer (Esri Leaflet).
// The service is shared publicly and supports anonymous queries.
var streamsLayer = L.esri.featureLayer({
  url: 'https://services1.arcgis.com/KNdRU5cN6ENqCTjk/arcgis/rest/services/Streams_Buffered_100_feet/FeatureServer/0',
  style: streamsStyle
});

// ---- Layers menu: base layers + overlays (hazard layers off by default) ----
var baseLayers = {
  "Esri World Topo": esriTopo,
  "OpenStreetMap": osm
};
var overlays = {
  "Mine Sites": markers,
  "Alluvial Aquifers": alluvialLayer,
  "Municipal Boundaries": municipalLayer,
  "Streams": streamsLayer
};
L.control.layers(baseLayers, overlays, { collapsed: false, position: 'topleft' }).addTo(map);

// ---- Legend (mine hazard classes + badge note) ----
var legend = L.control({ position: 'topright' });
legend.onAdd = function () {
  var div = L.DomUtil.create('div', 'info legend');
  div.innerHTML = '<h4>Hazard Risk</h4>';
  riskMeta.forEach(function (m) {
    div.innerHTML +=
      '<div class="row"><span class="swatch" style="background:' + m.color + ';"></span>' +
      '<b>' + m.name + '</b></div>';
  });
  div.innerHTML += '<div class="legend-note">Cluster badges shade by the mix of hazards</div>';
  return div;
};
legend.addTo(map);

// ---- Scale bar (updates automatically while zooming) ----
L.control.scale({ position: 'bottomleft', imperial: true, metric: true, maxWidth: 180 }).addTo(map);

// ---- North arrow ----
var NorthArrow = L.Control.extend({
  options: { position: 'bottomright' },
  onAdd: function () {
    var div = L.DomUtil.create('div', 'north-arrow');
    div.title = 'North';
    div.innerHTML = '<span class="north-n">N</span><span class="north-pointer"></span>';
    return div;
  }
});
map.addControl(new NorthArrow());
