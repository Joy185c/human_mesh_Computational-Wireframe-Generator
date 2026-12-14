# HUMAN MESH — Computational Portrait Generator

A browser-based generative art studio that transforms uploaded human photographs into triangulated computational wireframe portraits using adaptive importance sampling, optional MediaPipe facial landmark detection, and Delaunay triangulation.

## Features

- **Local Image Processing**: Upload or drag-and-drop JPG, JPEG, PNG, or WEBP images. All analysis runs locally in the browser.
- **Facial Landmark & Edge Analysis**: Uses MediaPipe Face Landmarker to anchor eyes, nose, lips, and jawline, with automatic fallback to Sobel edge + luminance analysis.
- **Adaptive Delaunay Triangulation**: Spatial-grid minimum-distance sampling concentrates thousands of small champagne/white triangles on lit facial features and larger copper/bronze triangles in shadows.
- **Real-Time Customization**: Adjust Point Density, Max Triangle Size, Face Detail, Edge Sensitivity, Line Thickness, Mesh Opacity, and Background Color.
- **5 Visual Presets**: Copper Wireframe, Golden Mesh, Silver Neural Mesh, White Particle Mesh, and Cyberpunk Mesh.
- **Interactive Animation & Comparison**: Optional organic particle drift, animated pulse lines, mouse interaction, underlay toggle, and side-by-side comparison.
- **High-Resolution PNG Export**: Export artwork at 1x, 2x, or 3x resolution.

## Running Locally

Serve the directory with any static HTTP server (required for ES modules):

```bash
npx serve .
# or
python -m http.server 8080
```

Then open `http://localhost:8080` in a modern browser.
