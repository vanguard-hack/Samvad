import sys, glob, os
from PIL import Image, ImageDraw
D=sys.argv[1]; out=sys.argv[2]
names=sorted(set(os.path.basename(f)[3:-9] for f in glob.glob(f"{D}/hs_*_ours.png")))
W,H=220,250; cols=4
c=Image.new("RGB",(cols*W*2, ((len(names)+cols-1)//cols)*(H+16)),"white"); d=ImageDraw.Draw(c)
for i,n in enumerate(names):
    o=Image.open(f"{D}/hs_{n}_ours.png").convert("RGB").crop((120,250,440,610)).resize((W,H))
    w=Image.open(f"{D}/hs_{n}_cwasa.png").convert("RGB").crop((150,262,290,392)).resize((W,H))
    x=(i%cols)*W*2; y=(i//cols)*(H+16)
    c.paste(o,(x,y+16)); c.paste(w,(x+W,y+16)); d.text((x+3,y+2),n,fill="black")
c.save(out)
