import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

function createIllustrationMaterial() {
  const material = new THREE.MeshStandardMaterial({
    color: '#963e36',
    roughness: 0.68,
  });
  material.onBeforeCompile = shader => {
    // Sample the texture in mesh space so it stays fixed on the surface as the camera moves.
    shader.vertexShader = 'varying vec3 vTissuePosition;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvTissuePosition = position;',
    );
    shader.fragmentShader = `
      varying vec3 vTissuePosition;

      float tissueHash(vec3 p) {
        p = fract(p * 0.3183099 + 0.17) * 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float tissueNoise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        vec3 t = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(tissueHash(i), tissueHash(i + vec3(1, 0, 0)), t.x),
              mix(tissueHash(i + vec3(0, 1, 0)), tissueHash(i + vec3(1, 1, 0)), t.x), t.y),
          mix(mix(tissueHash(i + vec3(0, 0, 1)), tissueHash(i + vec3(1, 0, 1)), t.x),
              mix(tissueHash(i + vec3(0, 1, 1)), tissueHash(i + vec3(1, 1, 1)), t.x), t.y),
          t.z
        );
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 tissue = vTissuePosition;
      float broad = tissueNoise(tissue * 3.4 + vec3(4.0));
      float mottling = 0.68 * broad + 0.32 * tissueNoise(tissue * 8.0);
      vec3 grainSpace = mat3(0.80, 0.60, 0.0, -0.48, 0.64, 0.60, 0.36, -0.48, 0.80) * tissue;
      float grain = tissueNoise(grainSpace * 28.0 + 0.65 * broad);
      // Blend muted red and warm brown tones and keep the finest detail in the highlights.
      vec3 tissueTone = mix(vec3(0.66, 0.47, 0.48), vec3(1.20, 1.23, 0.86), mottling);
      diffuseColor.rgb *= tissueTone * mix(0.94, 1.05, grain);
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor += 0.14 * (grain - 0.5) + 0.10 * (mottling - 0.5);
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      float relief = 0.001 * grain + 0.006 * mottling;
      vec3 dx = dFdx(-vViewPosition);
      vec3 dy = dFdy(-vViewPosition);
      vec3 rx = cross(dy, normal);
      vec3 ry = cross(normal, dx);
      float det = dot(dx, rx);
      vec3 gradient = sign(det) * (dFdx(relief) * rx + dFdy(relief) * ry);
      normal = normalize(max(abs(det), 1e-8) * normal - gradient);
    `);
  };
  return material;
}

export async function mountLiver() {
  const host = document.querySelector('#liver-view');
  const status = document.querySelector('#liver-status');
  const geometry = await new STLLoader().loadAsync(import.meta.env.BASE_URL + 'assets/liver.stl');
  geometry.deleteAttribute('normal');
  const surface = mergeVertices(geometry);
  geometry.dispose();
  surface.computeVertexNormals();
  surface.center();
  surface.computeBoundingSphere();
  const scale = 1.6 / surface.boundingSphere.radius;
  surface.scale(scale, scale, scale);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
  camera.position.set(0.35, 0.12, 5.7);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  host.append(renderer.domElement);

  const healthyMaterial = new THREE.MeshStandardMaterial({
    color: '#ad493d',
    roughness: 0.52,
  });
  const illustrationMaterial = createIllustrationMaterial();
  const model = new THREE.Mesh(surface, healthyMaterial);
  // Convert the anatomy mesh's Z-up axes to the viewer's Y-up axes.
  model.rotation.x = -Math.PI / 2;
  scene.add(model, new THREE.HemisphereLight('#ffe7d8', '#572a35', 2.1));

  const key = new THREE.DirectionalLight('#ffd8bc', 3.1);
  key.position.set(-3, 4, 5);
  const rim = new THREE.DirectionalLight('#ffc19e', 2.6);
  rim.position.set(4, 2, -4);
  scene.add(key, rim);

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enablePan = false;
  orbit.minDistance = 3.5;
  orbit.maxDistance = 9;
  orbit.saveState();
  const render = () => renderer.render(scene, camera);

  function resize() {
    const { clientWidth, clientHeight } = host;
    if (!clientWidth || !clientHeight) return;

    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight);
    render();
  }

  orbit.addEventListener('change', render);
  new ResizeObserver(resize).observe(host);
  resize();

  document.querySelectorAll('[data-turn]').forEach(button => {
    button.addEventListener('click', () => {
      camera.position.applyAxisAngle(camera.up, Number(button.dataset.turn) * Math.PI / 8);
      orbit.update();
    });
  });

  document.querySelector('#reset-view').addEventListener('click', () => orbit.reset());
  document.querySelector('.view-controls').hidden = false;
  status.hidden = true;

  const result = document.querySelector('#prediction');
  const selector = document.querySelector('#anatomy-selection');
  const caption = document.querySelector('#anatomy-example');
  function updateAnatomy() {
    const disease = selector.value === 'illustrative' ||
      (selector.value === 'prediction' && result.dataset.flagged === 'true');
    model.material = disease ? illustrationMaterial : healthyMaterial;
    const label = disease ? 'Illustrative diseased liver' : 'Healthy liver illustration';
    if (caption.textContent === label) return;
    caption.textContent = label;
    host.setAttribute('aria-label', 'Interactive 3D model — ' + caption.textContent);
    render();
  }

  selector.addEventListener('change', updateAnatomy);
  new MutationObserver(updateAnatomy).observe(result, {
    attributes: true,
    attributeFilter: ['data-flagged'],
  });
  updateAnatomy();
  document.querySelector('#anatomy-options').hidden = false;
}
