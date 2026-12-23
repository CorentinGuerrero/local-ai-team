"""Vector motion graphics in the project's palette. No code or asset URLs from the agent."""
import math

TAU = math.tau


def clamp(t):
    return min(1, max(0, t))


def draw_motif(d, kind, c, t, p, y):
    fg, pop, bg, line = (c[key] for key in ("fg", "accent", "bg", "line"))
    x = 540
    phase = 1 - (1-clamp(t/.85))**3

    def disk(a, b, r, color, outline=None, width=6):
        d.ellipse((a-r, b-r, a+r, b+r), color, outline, width)

    def ring(a, b, r, color, width=6):
        disk(a, b, r, None, color, width)

    def dot_path(points, ratio):
        d.line(points, line, 12, joint="curve")
        steps = clamp(ratio)*(len(points)-1)
        j = min(len(points)-2, int(steps))
        a, b = points[j]
        end_x, end_y = points[j+1]
        pos = (a+(end_x-a)*(steps-j), b+(end_y-b)*(steps-j))
        d.line(points[:j+1]+[pos], pop, 12, joint="curve")
        return pos

    if kind == "flow":
        for j in range(3):
            start = y+(j-1)*155
            pts = [(193+u*680, start+(y-start)*(.5-.5*math.cos(u*math.pi))) for u in [i/60 for i in range(61)]]
            a, b = dot_path(pts, (t*.47 + j*.32) % 1)
            disk(193, start, 34, bg, fg, 8)
            disk(193, start, 14, pop)
            disk(a, b, 16, pop)
        d.rounded_rectangle((785,y-83,951,y+83), 31, fg)
        for j in range(3):
            d.rounded_rectangle((821,y-44+36*j,915-13*j,y-28+36*j),8,bg)
    elif kind == "parcel":
        cy = y-24 + 6*math.sin(3*t)
        d.polygon([(x-158,cy-99),(x,cy-175),(x+158,cy-99),(x,cy-23)],fill=c["panel"],outline=fg,width=9)
        d.polygon([(x-158,cy-99),(x,cy-23),(x,cy+151),(x-158,cy+75)],fill=fg)
        d.polygon([(x,cy-23),(x+158,cy-99),(x+158,cy+75),(x,cy+151)],fill=c["line"],outline=fg,width=9)
        d.line([(x-73,cy-136),(x+80,cy-61),(x+80,cy+10)],fill=pop,width=27,joint="curve")
        for i in range(7):
            a = x-127+12*i
            b = cy-33+i*6
            d.line((a,b,a,b+46),bg,4+i%3)
        scan = cy+145*math.sin(t*3)
        d.rounded_rectangle((302,scan-5,778,scan+5),5,pop)
        d.line((185,y+189,895,y+189),line,10)
        d.line((185,y+189,185+710*p,y+189),pop,10)
        for i in range(5):
            disk(185+177.5*i,y+189,17,pop if i <= 4*p else bg,fg,5)
    elif kind == "route":
        pts = [(184+712*u,y+122*math.sin(TAU*u+.7)) for u in [i/80 for i in range(81)]]
        a, b = dot_path(pts, .05+.95*p)
        for i in (0,40,80):
            disk(*pts[i],24,bg,fg,8)
        ring(a,b,39+7*math.sin(t*6),pop,4)
        disk(a,b,19,fg)
    elif kind == "timer":
        d.rounded_rectangle((493,y-223,587,y-192),10,fg)
        d.line((540,y-204,540,y-173),fg,13)
        ring(x,y+5,186,fg,11)
        angle = TAU*p
        d.arc((x-161,y-156,x+161,y+166),-90,360*p-90,pop,19)
        for j in range(12):
            dx, dy = math.cos(j*TAU/12), math.sin(j*TAU/12)
            d.line((x+120*dx,y+5+120*dy,x+133*dx,y+5+133*dy),fg,7)
        d.line((x,y+5,x+111*math.sin(angle),y+5-111*math.cos(angle)),fg,11)
        disk(x,y+5,18,pop)
    elif kind == "network":
        for j in range(6):
            a = x+326*math.cos(j*TAU/6+t*.14)*phase
            b = y+184*math.sin(j*TAU/6+t*.14)*phase
            d.line((x,y,a,b),line,9)
            u = (t*.65+j*.25)%1
            disk(x+(a-x)*u,y+(b-y)*u,10,pop)
            disk(a,b,30,fg)
            disk(a,b,12,bg)
        disk(x,y,74,pop)
        ring(x,y,38,bg,10)
    elif kind == "bars":
        for j in range(10):
            a = 198+69*j
            h = 68 + (202+71*math.sin(t*2+j))*(.5+.5*math.sin(t*3-j*.9))*phase
            d.rounded_rectangle((a,y-h/2,a+45,y+h/2),22,pop if j%3 else fg)
    elif kind == "branch":
        d.line((202,y+82,878,y+82),fg,12)
        pts = [(330,y+82),(417,y-92),(663,y-92),(750,y+82)]
        a, b = dot_path(pts, clamp(p*1.35))
        for i in (202,330,750,878):
            disk(i,y+82,27,bg,fg,9)
        for pos in pts[1:-1]:
            disk(*pos,27,bg,pop,9)
        disk(a,b,17,pop)
    elif kind == "code":
        d.rounded_rectangle((208,y-190,872,y+190),34,c["panel"],outline=fg,width=8)
        for j in range(3):
            disk(251+32*j,y-150,8,fg)
        for j, width in enumerate([332,434,269,368,198]):
            a = 259+[0,1,2,1,0][j]*53
            b = y-95+53*j
            u = clamp(t*2-j*.68)
            if u:
                d.rounded_rectangle((a,b,a+width*u,b+19),9,pop if j%2 else fg)
    elif kind == "sprout":
        top = y+148-271*phase
        d.line((x,y+148,x,top),fg,12)
        for j, side in enumerate((-1,1,-1,1)):
            u = clamp(t*1.4-.35*j)
            base = y+128-66*j*phase
            w = side*(164-15*j)*u
            h = (124+8*math.sin(3*t+j))*u
            # Two quadratic curves meet at the leaf tip.
            outline = []
            for k in range(41):
                v = k/40
                outline.append((x+w*(2*v-v*v), base-h*v*v))
            for k in range(40,-1,-1):
                v = k/40
                outline.append((x+w*v*v, base-h*(2*v-v*v)))
            d.polygon(outline,pop if j%2 else fg)
        d.rounded_rectangle((350,y+148,730,y+163),7,fg)
    elif kind == "sun":
        for j in range(12):
            a = j*TAU/12+t*.28
            dx, dy = math.cos(a), math.sin(a)
            d.line((x+145*dx,y+145*dy,x+191*dx,y+191*dy),fg,13)
        disk(x,y,104+9*math.sin(3*t),pop)
    elif kind == "bag":
        d.arc((459,y-213,621,y-20),180,360,fg,17)
        d.rounded_rectangle((362,y-116,718,y+183),34,c["panel"],outline=fg,width=11)
        for a in (459,621):
            disk(a,y-76,15,fg)
        disk(x,y+42,77*phase,pop)
        if p > .23:
            d.line(((502,y+41),(530,y+70),(583,y+13)),bg,13,joint="curve")
    elif kind == "layers":
        for j in (2,1,0):
            b = y+(j-1)*(79+16*math.sin(t*2))*phase
            d.polygon([(x-273,b),(x,b-111),(x+273,b),(x,b+111)],fill=[pop,c["panel"],fg][j],outline=fg,width=7)
    else:
        for j in range(3):
            w, h = 182+86*j, 115+38*j
            d.ellipse((x-w,y-h,x+w,y+h),outline=line,width=6)
            a = t*(1.3-j*.24)+TAU*j/3
            disk(x+w*math.cos(a),y+h*math.sin(a),20,fg)
        disk(x,y,73+6*math.cos(3*t),pop)
