"""montage.py out.png cols img1 img2 ... (labels = file names)"""
import sys
from PIL import Image, ImageDraw
out, cols, files = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
ims = [Image.open(f).convert("RGB") for f in files]
w, h = ims[0].size; s = 0.6
tw, th = int(w*s), int(h*s)
rows = (len(ims)+cols-1)//cols
c = Image.new("RGB", (cols*tw, rows*(th+18)), "white"); d = ImageDraw.Draw(c)
for i, (im, f) in enumerate(zip(ims, files)):
    x, y = (i % cols)*tw, (i//cols)*(th+18)
    c.paste(im.resize((tw, th)), (x, y+18)); d.text((x+4, y+3), f.split("/")[-1][:-4], fill="black")
c.save(out)
