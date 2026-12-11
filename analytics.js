if (location.origin === "https://mangosteen.github.io" && navigator.onLine) {
    const measurementId = "G-KHYK6GVMPN";
    window.dataLayer = window.dataLayer || [];
    function gtag() { window.dataLayer.push(arguments); }
    gtag("js", new Date());
    gtag("config", measurementId, {allow_google_signals:false, allow_ad_personalization_signals:false});
    const tag = document.createElement("script");
    tag.async = true;
    tag.src = "https://www.googletagmanager.com/gtag/js?id=" + measurementId;
    document.head.append(tag);

    window._hmt = window._hmt || [];
    const baiduTag = document.createElement("script");
    baiduTag.async = true;
    baiduTag.src = "https://hm.baidu.com/hm.js?c1a8960bbc0a7ae69ad1737f920d9e54";
    document.head.append(baiduTag);
}
