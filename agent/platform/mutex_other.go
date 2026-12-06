//go:build !windows

package platform

// AcquireSingleInstance is a no-op outside Windows.
func AcquireSingleInstance(_ string) (release func(), alreadyRunning bool, err error) {
	return func() {}, false, nil
}
