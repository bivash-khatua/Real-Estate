# Real-Estate

Scroll-driven property site built with Vite, Three.js, GSAP ScrollTrigger and Lenis.

    npm install
    npm run dev       # local development
    npm run build     # production files in dist/
    npm run preview   # serve dist/ locally

- `src/config.js`: phone, email, currency and the enquiry form endpoint. Edit before going live.
- `index.html`: all page text.
- `src/scene.js`, `src/frames.js`, `src/shaders.js`: the Three.js film player and its 4K upscaling. Scroll timing is at the top of `scene.js`.
- `src/warp.js`: lines up the main photo with the first nine frames of the interior walk, in position and colour, so the two overlap as one camera move. It matches the current files, so it must be remade if either is replaced with different footage.
- `npm run media`: rebuilds `public/frames` and the pictures from `ASSETS/`. Needs ffmpeg (`FFMPEG=...`) and Real-ESRGAN (`REALESRGAN=...`); the AI step takes about half an hour on an RTX 3050.
- `npm run noise`: rebuilds the 3D cloud shapes.
