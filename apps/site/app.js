const pause = document.querySelector('#pause')
const copy = document.querySelector('#copy')
let paused = matchMedia('(prefers-reduced-motion: reduce)').matches
let update = () => {}
function sync() {
  document.body.classList.toggle('paused', paused)
  pause.textContent = paused ? '▶' : 'Ⅱ'
  pause.ariaLabel = paused ? 'Animer les robots' : 'Suspendre les animations'
  update()
}
pause.onclick = () => { paused = !paused; sync() }
sync()
copy.onclick = async () => {
  const commands = document.querySelector('pre')
  try {
    await navigator.clipboard.writeText(commands.textContent)
    copy.textContent = 'Copié !'
  } catch {
    const selection = getSelection()
    selection.selectAllChildren(commands)
    copy.textContent = 'Copie la sélection'
  }
  setTimeout(() => { copy.textContent = 'Copier' }, 2500)
}

const stage = document.querySelector('.stage')
const fallback = stage.querySelector('.bots')
async function start() {
  const T = await import('three')
  const { RoundedBoxGeometry } = await import('three/addons/geometries/RoundedBoxGeometry.js')
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true })
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-3,3,3,-3,.1,30)
  camera.position.z = 10
  scene.add(new T.HemisphereLight(0xfffaff,0xffe6da,1.65))
  for (const [x,y,z,power] of [[-4,6,4,2.1],[4,3,-4,3.8]]) {
    const light = new T.DirectionalLight(0xffffff,power)
    light.position.set(x,y,z)
    scene.add(light)
  }
  const dark = new T.MeshStandardMaterial({color:0x151720,roughness:.26})
  const glow = new T.MeshBasicMaterial({color:0xfffdf0})
  const sphere = new T.SphereGeometry(.125,32,20)
  const robots = [
    [0xff591b,-1.13,.14,1,.22],
    [0x647afa,1.32,1.59,.66,-.24],
    [0x52d5ae,1,-1.18,.74,-.14]
  ].map(([color,x,y,size,tilt]) => {
    const shell = new T.MeshStandardMaterial({color,roughness:.32})
    const bot = new T.Group()
    scene.add(bot)
    bot.scale.setScalar(size)
    bot.position.set(x,y,0)
    function add(geometry,material,x,y,z) {
      const mesh = new T.Mesh(geometry,material)
      mesh.position.set(x,y,z)
      bot.add(mesh)
      return mesh
    }
    const box = (w,h,d,r) => new RoundedBoxGeometry(w,h,d,5,r)
    add(box(2.03,1.48,1.28,.43),shell,0,0,0)
    add(box(1.73,1.06,.48,.23),dark,0,0,.47)
    add(new T.CylinderGeometry(.032,.045,.36),dark,0,.88,0)
    add(sphere,shell,0,1.09,0)
    const eyes = []
    for (const side of [-1,1]) {
      add(box(.27,.58,.54,.13),shell,side*1.03,-.02,0)
      add(box(.4,.26,.56,.11),shell,side*.5,-.74,0)
      eyes.push(add(box(.155,.41,.16,.077),glow,side*.35,.035,.68))
    }
    return {bot,eyes,y,tilt}
  })
  let dx=0,dy=0,time=0,last=0,frame,visible=true
  stage.onpointermove = event => {
    const rect = stage.getBoundingClientRect()
    dx = (event.clientX-rect.left)/rect.width-.5
    dy = (event.clientY-rect.top)/rect.height-.5
  }
  stage.onpointerleave = () => { dx=dy=0 }
  function draw(now) {
    if (last && !paused) time += Math.min(now-last,50)/1000
    last=now
    robots.forEach(({bot,eyes,y,tilt},index) => {
      const phase = time*1.6+index*2
      bot.position.y = y+.085*Math.sin(phase)
      bot.rotation.z = tilt+.04*Math.cos(phase)
      bot.rotation.x += (.14+dy*.48-bot.rotation.x)*.1
      bot.rotation.y += ((index ? -.34 : .35)+dx*.68+.07*Math.sin(phase)-bot.rotation.y)*.1
      for (const eye of eyes) eye.scale.y = Math.min(1,.08+Math.abs(Math.cos(time*.83+index))*23)
    })
    renderer.render(scene,camera)
    if (!paused && visible) frame=requestAnimationFrame(draw)
  }
  update = () => {
    cancelAnimationFrame(frame)
    last=0
    draw(performance.now())
  }
  function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio,2))
    renderer.setSize(stage.clientWidth,stage.clientWidth,false)
    update()
  }
  resize()
  stage.append(renderer.domElement)
  fallback.hidden = true
  const observer = new IntersectionObserver(([entry]) => { visible=entry.isIntersecting; update() })
  observer.observe(stage)
  new ResizeObserver(resize).observe(stage)
  renderer.domElement.addEventListener('webglcontextlost', () => {
    fallback.hidden=false
    renderer.domElement.hidden=true
    observer.disconnect()
    visible=false
    cancelAnimationFrame(frame)
    update=()=>{}
  })
}
start().catch(error => console.warn('Animation CSS active',error))
