// INDEX theme: light by default, dark on request. Loaded in <head> before the page paints.
(function () {
    var KEY = 'index-theme';
    var saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) { }
    var theme = saved === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);

    function cssVar(name) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }

    // Chart.js reads colours when a chart is drawn, so point its defaults at the theme.
    function applyChartTheme() {
        if (!window.Chart) return;
        var text = cssVar('--text-muted') || '#5F6D66';
        var grid = cssVar('--border') || '#E2E8E4';
        window.Chart.defaults.color = text;
        window.Chart.defaults.borderColor = grid;
        window.Chart.defaults.font.family = "Inter, system-ui, sans-serif";
        var list = window.Chart.instances ? Object.values(window.Chart.instances) : [];
        list.forEach(function (chart) {
            var scales = chart.options.scales || {};
            Object.keys(scales).forEach(function (k) {
                if (scales[k].ticks) scales[k].ticks.color = text;
                if (scales[k].grid) scales[k].grid.color = grid;
            });
            var legend = chart.options.plugins && chart.options.plugins.legend;
            if (legend && legend.labels) legend.labels.color = text;
            chart.update('none');
        });
    }

    window.IndexTheme = {
        get: function () { return document.documentElement.getAttribute('data-theme') || 'light'; },
        set: function (t) {
            var next = t === 'dark' ? 'dark' : 'light';
            document.documentElement.setAttribute('data-theme', next);
            try { localStorage.setItem(KEY, next); } catch (e) { }
            applyChartTheme();
            var meta = document.querySelector('meta[name="theme-color"]');
            if (meta) meta.setAttribute('content', next === 'dark' ? '#0B0F0D' : '#FFFFFF');
        },
        toggle: function () { this.set(this.get() === 'dark' ? 'light' : 'dark'); },
        applyChartTheme: applyChartTheme
    };

    document.addEventListener('click', function (e) {
        var btn = e.target.closest && e.target.closest('[data-theme-toggle]');
        if (btn) { e.preventDefault(); window.IndexTheme.toggle(); }
    });
    window.addEventListener('load', applyChartTheme);
})();
