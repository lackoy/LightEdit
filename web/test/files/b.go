package main

type point struct{ x, y int }

type (
	list  []point
	shape interface{ area() int }
)

func (p *point) move(dx int) { p.x += dx }

func main() {
	f := func() {}
	f()
}
