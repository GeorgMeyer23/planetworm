// Terrain shader: vertex-colored, flat-shaded via screen-space derivatives.
// One file, split on the __FRAGMENT__ marker by Planet.ts.

varying vec3 vColor;
varying vec3 vWorldPos;

void main() {
  vColor = color;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}

// __FRAGMENT__

uniform vec3 lightDir;
uniform vec3 lightColor;
uniform vec3 rimDir;
uniform vec3 rimColor;
uniform vec3 ambientColor;

varying vec3 vColor;
varying vec3 vWorldPos;

void main() {
  // Per-face normal from position derivatives -> hard flat shading.
  vec3 normal = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  // Make sure the normal faces the camera regardless of winding convention.
  if (dot(normal, cameraPosition - vWorldPos) < 0.0) normal = -normal;
  float diffuse = max(dot(normal, normalize(lightDir)), 0.0);
  float rim = max(dot(normal, normalize(rimDir)), 0.0);
  vec3 col = vColor * (ambientColor + lightColor * diffuse + rimColor * rim);
  gl_FragColor = vec4(col, 1.0);
}
