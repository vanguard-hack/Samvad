// Stand-in for the XSLTProcessor removed from Chrome: forwards the transform to a local lxml endpoint.
if (typeof XSLTProcessor === "undefined") {
  window.XSLTProcessor = class {
    importStylesheet(dom) { this.xsl = new XMLSerializer().serializeToString(dom); }
    transformToDocument(node) {
      const x = new XMLHttpRequest(); x.open("POST", "/__xslt", false);
      x.send(new XMLSerializer().serializeToString(node));
      return new DOMParser().parseFromString(x.responseText, "application/xml");
    }
  };
}
